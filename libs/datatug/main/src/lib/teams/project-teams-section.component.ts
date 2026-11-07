import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonNote,
  IonSpinner,
} from '@ionic/angular';
import { SneatUserService } from '@sneat/auth-core';
import {
  Subject,
  catchError,
  combineLatest,
  map,
  of,
  startWith,
  switchMap,
  tap,
  takeUntil,
} from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { teamMembershipStatus } from './team-membership-state';
import { businessTeams, DatatugTeam } from './team-models';
import { TeamsApiService } from './teams-api.service';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { IProjectRef, isSharedProjectRef } from '../core/project-context';
import { ProjectSpaceAccessPanelComponent } from './project-space-access-panel.component';

interface ProjectTeamsView {
  readonly status: 'loading' | 'signed-out' | 'error' | 'ready' | 'unsupported';
  readonly ref?: IProjectRef;
  readonly teams?: readonly DatatugTeam[];
  readonly actor?: string;
  readonly teamIDs?: readonly string[];
  readonly manageableTeamIDs?: readonly string[];
}

/** The project's linked business teams: a section of the Project menu page, never a page of its own. */
@Component({
  selector: 'sneat-datatug-project-teams-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButton,
    IonCard,
    IonCardContent,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonNote,
    IonSpinner,
    ProjectSpaceAccessPanelComponent,
  ],
  template: `
    @if (native()) {
      <sneat-datatug-project-space-access-panel />
      @if (view().status === 'ready' && linkedTeams().length) {
        <ion-card>
          <ion-item-divider color="light"
            ><ion-label>Legacy team associations</ion-label></ion-item-divider
          >
          <ion-card-content
            ><p>
              These older organizational team associations are separate from the
              access grants above. They are kept for reference, are not
              converted into access roles, and are read-only for this
              Space-backed project.
            </p></ion-card-content
          >
          <ion-list aria-label="Legacy team associations">
            @for (team of linkedTeams(); track team.id) {
              <ion-item>
                <ion-label class="ion-text-wrap"
                  ><a [routerLink]="['/team', team.id]">{{ team.title }}</a>
                  <p>{{ team.type }} · Legacy association (read-only)</p>
                </ion-label>
                <ion-note slot="end">Legacy</ion-note>
              </ion-item>
            }
          </ion-list>
        </ion-card>
      }
    } @else {
      <ion-card>
        <ion-item-divider color="light"
          ><ion-label>Project teams</ion-label>
          @if (view().status === 'ready') {
            <ion-button
              slot="end"
              fill="clear"
              aria-label="Add team"
              [disabled]="choosingTeam() || eligibleTeams().length === 0"
              (click)="choosingTeam.set(true)"
              >Add team</ion-button
            >
          }
        </ion-item-divider>
        @switch (view().status) {
          @case ('loading') {
            <ion-card-content><ion-spinner /> Loading teams…</ion-card-content>
          }
          @case ('signed-out') {
            <ion-card-content
              ><p>Sign in to see this project's teams.</p>
              <ion-button routerLink="/login"
                >Sign in</ion-button
              ></ion-card-content
            >
          }
          @case ('error') {
            <ion-card-content
              ><p role="alert">The project's teams could not be loaded.</p>
              <ion-button (click)="retry()">Retry</ion-button></ion-card-content
            >
          }
          @case ('unsupported') {
            <ion-card-content
              >Teams are available for cloud projects. This project's provider
              cannot be organized into teams.</ion-card-content
            >
          }
          @case ('ready') {
            <ion-card-content
              >Organizing a project here does not change who can access
              it.</ion-card-content
            >
            <ion-list>
              @for (team of linkedTeams(); track team.id) {
                <ion-item>
                  <ion-label class="ion-text-wrap"
                    ><a [routerLink]="['/team', team.id]">{{ team.title }}</a>
                    <p>{{ team.type }} · Linked</p>
                    @if (saveErrors()[team.id]) {
                      <p role="alert">{{ saveErrors()[team.id] }}</p>
                    }
                  </ion-label>
                  @if (canManage(team.id)) {
                    <ion-button
                      slot="end"
                      fill="outline"
                      [disabled]="!!pending()[team.id]"
                      [attr.aria-label]="'Remove from ' + team.title"
                      (click)="setLinked(team.id, false)"
                    >
                      @if (pending()[team.id]) {
                        <ion-spinner name="lines-small" />
                      }
                      {{ saveErrors()[team.id] ? 'Retry' : 'Remove' }}
                    </ion-button>
                  } @else {
                    <ion-note slot="end">{{ 'Linked' }}</ion-note>
                  }
                </ion-item>
              } @empty {
                <ion-item
                  ><ion-label class="ion-text-wrap"
                    >No teams are linked to this project yet.</ion-label
                  ></ion-item
                >
              }
            </ion-list>
            @if (choosingTeam()) {
              <ion-item-divider color="light"
                ><ion-label>Choose a team</ion-label>
                <ion-button
                  slot="end"
                  fill="clear"
                  aria-label="Cancel adding team"
                  [disabled]="hasPending()"
                  (click)="choosingTeam.set(false)"
                  >Cancel</ion-button
                >
              </ion-item-divider>
              <ion-list aria-label="Available teams">
                @for (team of eligibleTeams(); track team.id) {
                  <ion-item>
                    <ion-label class="ion-text-wrap"
                      >{{ team.title }}
                      <p>{{ team.type }}</p>
                      @if (saveErrors()[team.id]) {
                        <p role="alert">{{ saveErrors()[team.id] }}</p>
                      }
                    </ion-label>
                    <ion-button
                      slot="end"
                      fill="outline"
                      [disabled]="hasPending()"
                      [attr.aria-label]="'Add ' + team.title"
                      (click)="setLinked(team.id, true)"
                    >
                      @if (pending()[team.id]) {
                        <ion-spinner name="lines-small" />
                      }
                      {{ saveErrors()[team.id] ? 'Retry' : 'Add' }}
                    </ion-button>
                  </ion-item>
                } @empty {
                  <ion-item
                    ><ion-label
                      >No more teams are available to add.</ion-label
                    ></ion-item
                  >
                }
              </ion-list>
            }
            <ion-card-content
              ><ion-button fill="clear" routerLink="/teams"
                >All your teams</ion-button
              ></ion-card-content
            >
          }
        }
      </ion-card>
    }
  `,
})
export class ProjectTeamsSectionComponent implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TeamsApiService);
  private readonly refresh = new Subject<void>();
  private readonly destroyed = new Subject<void>();
  private readonly projectRef = new ProjectTracker(this.destroyed, this.route)
    .projectRef;
  private readonly contextChanged = new Subject<void>();
  private generation = 0;
  /** The compatibility page keeps the legacy organizational surface; the Project menu owns native access. */
  readonly legacyOnly = input(false);
  private readonly scopeRef = signal<IProjectRef | undefined>(undefined);
  protected readonly pending = signal<Readonly<Record<string, boolean>>>({});
  protected readonly saveErrors = signal<Readonly<Record<string, string>>>({});
  protected readonly view = signal<ProjectTeamsView>({ status: 'loading' });
  protected readonly choosingTeam = signal(false);
  protected readonly native = computed(() => {
    const ref = this.scopeRef();
    return !this.legacyOnly() && !!ref && isSharedProjectRef(ref);
  });
  protected readonly linkedTeams = computed(
    () => this.view().teams?.filter((team) => this.isLinked(team.id)) ?? [],
  );
  protected readonly eligibleTeams = computed(
    () =>
      this.view().teams?.filter(
        (team) => !this.isLinked(team.id) && this.canManage(team.id),
      ) ?? [],
  );
  protected readonly hasPending = computed(() =>
    Object.values(this.pending()).some(Boolean),
  );

  constructor() {
    combineLatest([
      inject(SneatUserService).userState,
      this.projectRef,
      this.refresh.pipe(startWith(undefined)),
    ])
      .pipe(
        tap(([, ref]) => {
          this.generation++;
          this.contextChanged.next();
          this.scopeRef.set(ref);
          this.choosingTeam.set(false);
          this.pending.set({});
          this.saveErrors.set({});
        }),
        switchMap(([state, ref]) => {
          const status = projectTeamsStatus(state, ref);
          if (status !== 'ready') return of<ProjectTeamsView>({ status, ref });
          const actor = state.user?.uid || '';
          return this.api.projectTeams(actor, ref).pipe(
            map(
              (response) =>
                ({
                  status: 'ready',
                  ref,
                  actor,
                  teams: businessTeams(state.record?.spaces),
                  teamIDs: response.teamIDs,
                  manageableTeamIDs: response.manageableTeamIDs,
                }) as ProjectTeamsView,
            ),
            startWith<ProjectTeamsView>({ status: 'loading', ref }),
            catchError(() => of<ProjectTeamsView>({ status: 'error', ref })),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((view) => this.view.set(view));
  }

  protected isLinked(teamID: string): boolean {
    return !!this.view().teamIDs?.includes(teamID);
  }
  protected canManage(teamID: string): boolean {
    return !!this.view().manageableTeamIDs?.includes(teamID);
  }

  protected setLinked(teamID: string, linked: boolean): void {
    const view = this.view();
    if (
      view.status !== 'ready' ||
      !view.actor ||
      !view.ref ||
      this.native() ||
      !this.canManage(teamID) ||
      this.pending()[teamID]
    )
      return;
    const generation = this.generation;
    this.pending.update((p) => ({ ...p, [teamID]: true }));
    this.saveErrors.update((errors) => ({ ...errors, [teamID]: '' }));
    this.api
      .setProjectTeam(view.actor, view.ref, teamID, linked)
      .pipe(takeUntil(this.contextChanged), takeUntil(this.destroyed))
      .subscribe({
        next: (response) => {
          if (generation !== this.generation) return;
          if (response.teamID !== teamID || response.linked !== linked) {
            this.pending.update((p) => ({ ...p, [teamID]: false }));
            this.saveErrors.update((errors) => ({
              ...errors,
              [teamID]: 'The change could not be confirmed. Retry.',
            }));
            return;
          }
          if (linked) this.choosingTeam.set(false);
          this.view.update((current) => ({
            ...current,
            teamIDs: linked
              ? [...new Set([...(current.teamIDs ?? []), teamID])]
              : current.teamIDs?.filter((id) => id !== teamID),
          }));
          this.pending.update((p) => ({ ...p, [teamID]: false }));
        },
        error: () => {
          if (generation !== this.generation) return;
          this.pending.update((p) => ({ ...p, [teamID]: false }));
          this.saveErrors.update((errors) => ({
            ...errors,
            [teamID]: 'The team link could not be saved. Retry.',
          }));
        },
      });
  }

  ngOnDestroy(): void {
    this.contextChanged.next();
    this.contextChanged.complete();
    this.destroyed.next();
    this.destroyed.complete();
  }

  protected retry(): void {
    this.refresh.next();
  }
}

/** Hosted metadata cannot safely validate a machine-local project selector. */
/** What the Teams section can show before reading teams: a project that can never have teams says so to everyone, signed in or not. */
export function projectTeamsStatus(
  state: Parameters<typeof teamMembershipStatus>[0],
  ref: IProjectRef | undefined,
): ProjectTeamsView['status'] {
  if (ref && !supportsTeamOrganization(ref)) return 'unsupported';
  return teamMembershipStatus(state);
}

export function supportsTeamOrganization(ref: IProjectRef): boolean {
  return (
    (ref.storeId === 'firestore' && !ref.projectApi) ||
    (['github', 'github.com'].includes(ref.storeId) &&
      ref.projectApi !== 'local')
  );
}
