import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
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
  firstValueFrom,
  takeUntil,
} from 'rxjs';
import { teamMembershipStatus } from './team-membership-state';
import { businessTeams, DatatugTeam } from './team-models';
import { TeamProject, TeamsApiService } from './teams-api.service';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { SpaceAccessApiService } from './space-access-api.service';
import { isSharedProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';

interface TeamView {
  readonly status: 'loading' | 'signed-out' | 'unavailable' | 'error' | 'ready';
  readonly team?: DatatugTeam;
  readonly actor?: string;
  readonly projects?: readonly TeamProject[];
}

@Component({
  selector: 'sneat-datatug-team-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonBackButton,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonMenuButton,
    IonSpinner,
    IonTitle,
    IonToolbar,
    PageContentComponent,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light">
        <ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button defaultHref="/teams"
        /></ion-buttons>
        <ion-title>{{ view().team?.title || 'Team' }}</ion-title>
      </ion-toolbar></ion-header
    >
    <ion-content color="light"
      ><sneat-datatug-page-content>
        <ion-card>
          <ion-item-divider color="light"
            ><ion-label
              >{{ view().team?.title || 'Team' }} projects</ion-label
            ></ion-item-divider
          >
          @switch (view().status) {
            @case ('loading') {
              <ion-card-content
                ><ion-spinner /> Loading projects…</ion-card-content
              >
            }
            @case ('signed-out') {
              <ion-card-content
                ><p>Sign in to see this team's projects.</p>
                <ion-button routerLink="/login"
                  >Sign in</ion-button
                ></ion-card-content
              >
            }
            @case ('unavailable') {
              <ion-card-content
                ><p>This team is unavailable or you are no longer a member.</p>
                <ion-button routerLink="/teams"
                  >Your teams</ion-button
                ></ion-card-content
              >
            }
            @case ('error') {
              <ion-card-content
                ><p role="alert">The team's projects could not be loaded.</p>
                <ion-button (click)="retry()"
                  >Retry</ion-button
                ></ion-card-content
              >
            }
            @case ('ready') {
              <ion-list>
                @for (project of view().projects; track projectKey(project)) {
                  <ion-item
                    [button]="!project.accessRequired"
                    [routerLink]="
                      project.accessRequired ? undefined : projectLink(project)
                    "
                    [detail]="!project.accessRequired"
                    ><ion-label
                      >{{ project.title || project.ref.projectId }}
                      @if (project.accessRequired) {
                        <p>Access required — ask a project Owner for access.</p>
                      }
                      @if (accessMessages()[projectKey(project)]) {
                        <p role="status">
                          {{ accessMessages()[projectKey(project)] }}
                        </p>
                      }
                    </ion-label>
                    @if (project.accessRequired) {
                      <ion-button
                        slot="end"
                        fill="outline"
                        [disabled]="!!checking()[projectKey(project)]"
                        (click)="checkAccess(project)"
                      >
                        @if (checking()[projectKey(project)]) {
                          <ion-spinner name="lines-small" />
                        }
                        Check access
                      </ion-button>
                    }
                  </ion-item>
                } @empty {
                  <ion-item
                    ><ion-label class="ion-text-wrap"
                      >No projects are linked to this team that you can
                      access.</ion-label
                    ></ion-item
                  >
                }
              </ion-list>
            }
          }
        </ion-card>
      </sneat-datatug-page-content></ion-content
    >
  `,
})
export class TeamPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(TeamsApiService);
  private readonly refresh = new Subject<void>();
  private readonly injector = inject(Injector);
  private readonly contextChanged = new Subject<void>();
  private epoch = 0;
  protected readonly checking = signal<Readonly<Record<string, boolean>>>({});
  protected readonly accessMessages = signal<Readonly<Record<string, string>>>(
    {},
  );
  protected readonly view = toSignal(
    combineLatest([
      inject(SneatUserService).userState,
      this.route.paramMap,
      this.refresh.pipe(startWith(undefined)),
    ]).pipe(
      tap(() => {
        this.epoch++;
        this.contextChanged.next();
        this.checking.set({});
        this.accessMessages.set({});
      }),
      switchMap(([state, params]) => {
        const status = teamMembershipStatus(state);
        if (status !== 'ready') return of<TeamView>({ status });
        const id = params.get('teamId');
        const team = businessTeams(state.record?.spaces).find(
          (t) => t.id === id,
        );
        if (!team) return of<TeamView>({ status: 'unavailable' });
        return this.api.teamProjects(state.user?.uid || '', team.id).pipe(
          map(
            (response) =>
              ({
                status: 'ready',
                actor: state.user?.uid,
                team,
                projects: response.projects,
              }) as TeamView,
          ),
          startWith<TeamView>({ status: 'loading', team }),
          catchError(() => of<TeamView>({ status: 'error', team })),
        );
      }),
    ),
    { initialValue: { status: 'loading' } as TeamView },
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.contextChanged.next();
      this.contextChanged.complete();
    });
  }
  protected async checkAccess(project: TeamProject): Promise<void> {
    const view = this.view(),
      epoch = this.epoch,
      key = this.projectKey(project);
    if (
      view.status !== 'ready' ||
      !view.actor ||
      !view.team ||
      !project.accessRequired ||
      this.checking()[key]
    )
      return;
    if (!isSharedProjectRef(project.ref)) {
      this.accessMessages.update((messages) => ({
        ...messages,
        [key]: 'This provider does not support team admission.',
      }));
      return;
    }
    this.checking.update((pending) => ({ ...pending, [key]: true }));
    this.accessMessages.update((messages) => ({ ...messages, [key]: '' }));
    try {
      const result = await firstValueFrom(
        this.injector
          .get(SpaceAccessApiService)
          .admit(view.actor, { ...project.ref }, view.team.id)
          .pipe(takeUntil(this.contextChanged)),
      );
      if (epoch !== this.epoch) return;
      if (result.state === 'admitted')
        await this.router.navigateByUrl(this.projectLink(project));
      else
        this.accessMessages.update((messages) => ({
          ...messages,
          [key]:
            result.state === 'suppressed'
              ? 'A project Owner must explicitly readmit you.'
              : 'Current membership, plan or capacity does not permit access. Ask a project Owner.',
        }));
    } catch {
      if (epoch === this.epoch)
        this.accessMessages.update((messages) => ({
          ...messages,
          [key]: 'Access could not be checked. Retry when ready.',
        }));
    } finally {
      if (epoch === this.epoch)
        this.checking.update((pending) => ({ ...pending, [key]: false }));
    }
  }
  protected retry(): void {
    this.refresh.next();
  }
  protected projectKey(project: TeamProject): string {
    return JSON.stringify(project.ref);
  }
  protected projectLink(project: TeamProject) {
    return this.router.parseUrl(projectPageHref(project.ref));
  }
}
