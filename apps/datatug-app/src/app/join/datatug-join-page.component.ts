import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { SneatAuthStateService } from '@sneat/auth-core';
import { InviteService } from '@sneat/extension-contactus';
import type { IJoinSpaceInfoResponse } from '@sneat/extension-contactus-contract';
import type { IProjectInvite, JoinEligibility } from '@sneat/datatug-main';
import {
  JOIN_PROJECT_API,
  JoinPageRefusal,
  joinPageRefusal,
} from './join-project-api';
import { projectUrl } from '@datatug/project-address';
import { Subscription } from 'rxjs';
import {
  forgetJoinInvite,
  isJoinId,
  pinFromFragment,
  recallJoinInvite,
  rememberJoinInvite,
} from './join-invite-storage';

type JoinPageState =
  'invalid' | 'loading' | 'ready' | 'info-failed' | 'joining' | 'join-failed';

/**
 * DataTug's own join page for a project invite, `/join/:spaceType?id=<inviteID>&project=<projectID>#pin=<pin>`
 * (first-cloud-project-journey REQ share-with-a-friend). It reads `join_info` anonymously through contactus's
 * `InviteService` (wired here, in the app, the composition root: `sneat-extension-contract-only-imports`), asks for
 * sign-in at Join, checks `join_eligibility` (no side effects; it gives the project title, the upgrade prompt or
 * "no longer available"), then calls `join_project` and opens the project's Overview. It never uses Sneat's
 * `JoinSpacePageComponent`, which accepts the invite itself and navigates away.
 */
@Component({
  selector: 'datatug-join-page',
  // contactus's implementation, wired at the composition root (the app), never in datatug-main.
  providers: [InviteService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonCard,
    IonCardContent,
    IonItemDivider,
    IonLabel,
    IonButton,
    IonSkeletonText,
  ],
  styles: `
    .join {
      max-width: 640px;
      margin: 0 auto;
    }
    .join-note {
      color: var(--ion-color-medium);
      font-size: 0.9rem;
    }
  `,
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-title>Join a DataTug project</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content color="light">
      <div class="join">
        @switch (state()) {
          @case ('invalid') {
            <ion-card data-testid="join-invalid">
              <ion-item-divider color="warning">
                <ion-label>This invite link is incomplete</ion-label>
              </ion-item-divider>
              <ion-card-content>
                <p>
                  Ask the person who invited you to copy the invite link again,
                  and open it as it is.
                </p>
              </ion-card-content>
            </ion-card>
          }
          @case ('info-failed') {
            <ion-card data-testid="join-info-failed">
              <ion-item-divider color="warning">
                <ion-label>This invite could not be opened</ion-label>
              </ion-item-divider>
              <ion-card-content>
                <p>
                  It may have expired or already been used. Ask for a new invite
                  link.
                </p>
                <ion-button fill="outline" (click)="retry()"
                  >Try again</ion-button
                >
              </ion-card-content>
            </ion-card>
          }
          @default {
            <ion-card data-testid="join-card">
              <ion-item-divider color="light">
                <ion-label data-testid="join-heading">{{
                  heading()
                }}</ion-label>
              </ion-item-divider>
              <ion-card-content>
                @if (info(); as joinInfo) {
                  <p data-testid="join-inviter">
                    {{ joinInfo.invite.from.title || 'Someone' }} invited you to
                    the DataTug project in "{{
                      joinInfo.space.title || 'their Space'
                    }}".
                  </p>
                } @else {
                  <ion-skeleton-text animated aria-label="Loading the invite" />
                }

                @if (refusal(); as refused) {
                  @if (refused.reason === 'plan_required') {
                    <p role="status" data-testid="join-upgrade">
                      Joining needs a Pro plan: yours, or your friend's with
                      room for one more collaborator. Nothing has changed, and
                      your invite stays valid after you upgrade.
                    </p>
                    @if (refused.upgradeUrl) {
                      <ion-button
                        data-testid="join-upgrade-link"
                        [href]="refused.upgradeUrl"
                        >Upgrade to Pro</ion-button
                      >
                    }
                  } @else {
                    <p role="status" data-testid="join-unavailable">
                      This project is no longer available.
                    </p>
                  }
                } @else if (!signedIn()) {
                  <ion-button
                    data-testid="join-sign-in"
                    [disabled]="!info()"
                    (click)="signInToJoin()"
                    >Sign in to join</ion-button
                  >
                } @else if (eligibility()?.allowed) {
                  <ion-button
                    data-testid="join-button"
                    [disabled]="state() === 'joining'"
                    (click)="join()"
                    >{{
                      state() === 'joining' ? 'Joining…' : 'Join'
                    }}</ion-button
                  >
                } @else if (eligibilityFailed()) {
                  <p role="status">Your access could not be checked.</p>
                  <ion-button fill="outline" (click)="checkEligibility()"
                    >Try again</ion-button
                  >
                } @else {
                  <ion-skeleton-text
                    animated
                    aria-label="Checking whether you can join"
                  />
                }
                @if (state() === 'join-failed') {
                  <p role="alert" data-testid="join-failed">
                    Joining failed. Try again in a moment.
                  </p>
                }
              </ion-card-content>
            </ion-card>
          }
        }
      </div>
    </ion-content>
  `,
})
export class DatatugJoinPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly inviteService = inject(InviteService);
  private readonly sharing = inject(JOIN_PROJECT_API);
  private readonly auth = inject(SneatAuthStateService);

  private readonly spaceType: string;
  private readonly inviteID?: string;
  private readonly projectID?: string;
  private readonly pin?: string;

  protected readonly state = signal<JoinPageState>('loading');
  protected readonly info = signal<IJoinSpaceInfoResponse | undefined>(
    undefined,
  );
  protected readonly eligibility = signal<JoinEligibility | undefined>(
    undefined,
  );
  protected readonly eligibilityFailed = signal(false);
  private readonly joinRefusal = signal<JoinPageRefusal | undefined>(undefined);
  /** A refusal from `join_project` itself, or the one `join_eligibility` reported up front. */
  protected readonly refusal = computed((): JoinPageRefusal | undefined => {
    const refused = this.joinRefusal();
    if (refused) return refused;
    const eligibility = this.eligibility();
    return eligibility && !eligibility.allowed
      ? joinPageRefusal(eligibility)
      : undefined;
  });
  protected readonly heading = computed(() => {
    const title = this.eligibility()?.title;
    return title
      ? `Join the DataTug project "${title}"`
      : 'Join a DataTug project';
  });
  private readonly authState = toSignal(this.auth.authState, {
    initialValue: undefined,
  });
  protected readonly signedIn = computed(() => {
    const state = this.authState();
    return (
      state?.status === 'authenticated' &&
      !!state.user?.uid &&
      state.user.isAnonymous !== true
    );
  });
  private eligibilityRead?: Subscription;

  constructor() {
    const snapshot = this.route.snapshot;
    this.spaceType = isJoinId(snapshot.paramMap.get('spaceType'))
      ? (snapshot.paramMap.get('spaceType') as string)
      : 'group';
    const inviteID = snapshot.queryParamMap.get('id');
    if (isJoinId(inviteID)) {
      const recalled = recallJoinInvite(inviteID);
      const project = snapshot.queryParamMap.get('project');
      const projectID = isJoinId(project) ? project : recalled?.project;
      const pin = pinFromFragment(snapshot.fragment) ?? recalled?.pin;
      if (projectID && pin) {
        this.inviteID = inviteID;
        this.projectID = projectID;
        this.pin = pin;
        rememberJoinInvite(inviteID, { project: projectID, pin });
        if (!snapshot.fragment) this.restoreAddress();
      }
    }
    if (!this.invite()) this.state.set('invalid');
    else this.loadInfo();

    effect(() => {
      const signedIn = this.signedIn();
      const info = this.info();
      untracked(() => {
        if (signedIn && info) this.checkEligibility();
      });
    });
  }

  /** The invite this page joins; `join_info` supplies the Space. */
  private invite(): Omit<IProjectInvite, 'spaceID'> | undefined {
    return this.inviteID && this.projectID && this.pin
      ? { inviteID: this.inviteID, projectID: this.projectID, pin: this.pin }
      : undefined;
  }

  private projectInvite(): IProjectInvite | undefined {
    const invite = this.invite();
    const spaceID = this.info()?.space?.id;
    return invite && spaceID ? { ...invite, spaceID } : undefined;
  }

  /** Back from sign-in without the fragment: put `#pin` back so the address is the link that was opened. */
  private restoreAddress(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { id: this.inviteID, project: this.projectID },
      fragment: `pin=${this.pin}`,
      replaceUrl: true,
    });
  }

  protected retry(): void {
    this.loadInfo();
  }

  private loadInfo(): void {
    const invite = this.invite();
    if (!invite) return;
    this.state.set('loading');
    this.inviteService.getSpaceJoinInfo(invite.inviteID, invite.pin).subscribe({
      next: (info) => {
        this.info.set(info);
        this.state.set('ready');
      },
      error: () => this.state.set('info-failed'),
    });
  }

  protected checkEligibility(): void {
    const invite = this.projectInvite();
    if (!invite) return;
    this.eligibilityRead?.unsubscribe();
    this.eligibilityFailed.set(false);
    this.eligibility.set(undefined);
    this.eligibilityRead = this.sharing.joinEligibility(invite).subscribe({
      next: (eligibility) => this.eligibility.set(eligibility),
      error: () => this.eligibilityFailed.set(true),
    });
  }

  protected signInToJoin(): void {
    const invite = this.invite();
    if (!invite) return;
    rememberJoinInvite(invite.inviteID, {
      project: invite.projectID,
      pin: invite.pin,
    });
    // The pin stays out of the address: it is kept in sessionStorage across the round trip.
    const returnTo = this.router.serializeUrl(
      this.router.createUrlTree(['/join', this.spaceType], {
        queryParams: { id: invite.inviteID, project: invite.projectID },
      }),
    );
    void this.router.navigate(['/login'], { queryParams: { returnTo } });
  }

  protected join(): void {
    const invite = this.projectInvite();
    if (!invite || this.state() === 'joining') return;
    this.state.set('joining');
    this.joinRefusal.set(undefined);
    this.sharing.joinProject(invite).subscribe({
      next: (joined) => {
        forgetJoinInvite(invite.inviteID);
        void this.router.navigateByUrl(
          projectUrl(
            {
              storeId: 'firestore',
              spaceID: joined.spaceID,
              projectId: joined.projectID,
            },
            'overview',
          ),
        );
      },
      error: (error: unknown) => {
        const refusal = joinPageRefusal(error);
        if (refusal) {
          this.joinRefusal.set(refusal);
          this.state.set('ready');
        } else {
          this.state.set('join-failed');
        }
      },
    });
  }
}

export { JOIN_PROJECT_API } from './join-project-api';
