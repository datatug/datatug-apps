import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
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
  IonNote,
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
} from 'rxjs';
import { teamMembershipStatus } from './team-membership-state';
import { businessTeams, DatatugTeam } from './team-models';
import { TeamsApiService } from './teams-api.service';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { projectPageHref } from '../nav/project-page-href';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { IProjectRef } from '../core/project-context';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

interface ProjectTeamsView {
  readonly status: 'loading' | 'signed-out' | 'error' | 'ready';
  readonly ref?: IProjectRef;
  readonly teams?: readonly DatatugTeam[];
}

@Component({
  selector: 'sneat-datatug-project-teams-page',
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
    IonNote,
    IonSpinner,
    IonTitle,
    IonToolbar,
    PageContentComponent,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light">
        <ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button [defaultHref]="overviewHref()"
        /></ion-buttons>
        <ion-title>Project teams</ion-title>
      </ion-toolbar></ion-header
    >
    <ion-content color="light"
      ><sneat-datatug-page-content>
        <ion-card>
          <ion-item-divider color="light"
            ><ion-label>Teams</ion-label></ion-item-divider
          >
          @switch (view().status) {
            @case ('loading') {
              <ion-card-content
                ><ion-spinner /> Loading teams…</ion-card-content
              >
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
                <ion-button (click)="retry()"
                  >Retry</ion-button
                ></ion-card-content
              >
            }
            @case ('ready') {
              <ion-list>
                @for (team of view().teams; track team.id) {
                  <ion-item button [routerLink]="['/team', team.id]" detail
                    ><ion-label>{{ team.title }}</ion-label
                    ><ion-note slot="end">{{ team.type }}</ion-note></ion-item
                  >
                } @empty {
                  <ion-item
                    ><ion-label class="ion-text-wrap"
                      >This project is not linked to any of your
                      teams.</ion-label
                    ></ion-item
                  >
                }
              </ion-list>
              <ion-card-content
                ><ion-button fill="clear" routerLink="/teams"
                  >All your teams</ion-button
                ></ion-card-content
              >
            }
          }
        </ion-card>
      </sneat-datatug-page-content></ion-content
    >
  `,
})
export class ProjectTeamsPageComponent implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TeamsApiService);
  private readonly refresh = new Subject<void>();
  private readonly destroyed = new Subject<void>();
  private readonly projectRef = new ProjectTracker(this.destroyed, this.route)
    .projectRef;
  protected readonly view = toSignal(
    combineLatest([
      inject(SneatUserService).userState,
      this.projectRef,
      this.refresh.pipe(startWith(undefined)),
    ]).pipe(
      takeUntilDestroyed(),
      switchMap(([state, ref]) => {
        const status = teamMembershipStatus(state);
        if (status !== 'ready') return of<ProjectTeamsView>({ status, ref });
        return this.api.projectTeams(ref).pipe(
          map(
            (response) =>
              ({
                status: 'ready',
                ref,
                teams: businessTeams(state.record?.spaces).filter((t) =>
                  response.teamIDs.includes(t.id),
                ),
              }) as ProjectTeamsView,
          ),
          startWith<ProjectTeamsView>({ status: 'loading', ref }),
          catchError(() => of<ProjectTeamsView>({ status: 'error', ref })),
        );
      }),
    ),
    { initialValue: { status: 'loading' } as ProjectTeamsView },
  );

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }

  protected retry(): void {
    this.refresh.next();
  }
  protected overviewHref(): string {
    return projectPageHref(this.view().ref, 'overview');
  }
}
