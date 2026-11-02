import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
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
import { teamMembershipStatus } from './team-membership-state';
import { businessTeams } from './team-models';
import { PageContentComponent } from '../components/page-content/page-content.component';

@Component({
  selector: 'sneat-datatug-teams-page',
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
    <ion-header>
      <ion-toolbar color="light">
        <ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button defaultHref="/"
        /></ion-buttons>
        <ion-title>Teams</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content color="light">
      <sneat-datatug-page-content>
        <ion-card>
          <ion-item-divider color="light"
            ><ion-label>Teams</ion-label></ion-item-divider
          >
          @if (status() === 'loading') {
            <ion-card-content><ion-spinner /> Loading teams…</ion-card-content>
          } @else if (status() === 'signed-out') {
            <ion-card-content>
              <p>Sign in to see your teams and their projects.</p>
              <ion-button
                routerLink="/login"
                [queryParams]="{ returnUrl: '/teams' }"
                >Sign in</ion-button
              >
            </ion-card-content>
          } @else if (status() === 'error') {
            <ion-card-content>
              <p role="alert">Your teams could not be loaded.</p>
              <ion-button (click)="reload()">Retry</ion-button>
            </ion-card-content>
          } @else {
            <ion-list>
              @for (team of teams(); track team.id) {
                <ion-item button [routerLink]="['/team', team.id]" detail>
                  <ion-label>{{ team.title }}</ion-label
                  ><ion-note slot="end">{{ team.type }}</ion-note>
                </ion-item>
              } @empty {
                <ion-item
                  ><ion-label class="ion-text-wrap"
                    >You do not belong to any teams yet. Business spaces such as
                    teams, departments and companies appear here.</ion-label
                  ></ion-item
                >
              }
            </ion-list>
          }
        </ion-card>
      </sneat-datatug-page-content>
    </ion-content>
  `,
})
export class TeamsPageComponent {
  protected readonly state = toSignal(inject(SneatUserService).userState);
  protected readonly status = computed(() =>
    teamMembershipStatus(this.state()),
  );
  protected readonly teams = computed(() =>
    businessTeams(
      this.status() === 'ready' ? this.state()?.record?.spaces : undefined,
    ),
  );

  protected reload(): void {
    location.reload();
  }
}
