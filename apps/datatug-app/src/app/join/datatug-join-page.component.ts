import {
  DestroyRef,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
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
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import { InviteService } from '@sneat/extension-contactus';
import type { IJoinSpaceInfoResponse } from '@sneat/extension-contactus-contract';
import type { IProjectInvite, JoinEligibility } from '@sneat/datatug-main';
import {
  JOIN_PROJECT_API,
  JoinPageRefusal,
  isInviteGoneFailure,
  isProjectAccessRefused,
  joinPageRefusal,
} from './join-project-api';
import { projectUrl } from '@datatug/project-address';
import {
  Subscription,
  catchError,
  first,
  map,
  of,
  switchMap,
  timeout,
} from 'rxjs';
import {
  forgetJoinInvite,
  isJoinId,
  pinFromFragment,
  recallJoinInvite,
  rememberJoinInvite,
} from './join-invite-storage';

type JoinPageState =
  | 'invalid'
  | 'invite-gone'
  | 'loading'
  | 'ready'
  | 'info-failed'
  | 'joining'
  | 'join-failed';

/** How long the join page waits for the user record before it asks `project_access` instead. */
const USER_RECORD_WAIT_MS = 5000;

/** `join_info` sends the Space's ID as a top-level `spaceID`; its `space` brief carries no ID. */
type JoinInfo = IJoinSpaceInfoResponse & { readonly spaceID?: string };

/**
 * DataTug's own join page for a project invite, `/join/:spaceType?id=<inviteID>&project=<projectID>#pin=<pin>`
 * (first-cloud-project-journey REQ share-with-a-friend). It reads `join_info` anonymously through contactus's
 * `InviteService` (wired here, in the app, the composition root: `sneat-extension-contract-only-imports`), asks for
 * sign-in at Join, checks `join_eligibility` (it changes no project or invite state but counts a PIN attempt; it gives the project title, the upgrade prompt or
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
                  Open the invite link you were sent again, in this browser. If
                  that does not help, ask the person who invited you to copy it
                  again.
                </p>
              </ion-card-content>
            </ion-card>
          }
          @case ('invite-gone') {
            <ion-card data-testid="join-invite-gone">
              <ion-item-divider color="warning">
                <ion-label>This invite is no longer valid</ion-label>
              </ion-item-divider>
              <ion-card-content>
                <p>
                  It may have expired or already been used. Ask the person who
                  invited you for a new invite link.
                </p>
              </ion-card-content>
            </ion-card>
          }
          @case ('info-failed') {
            <ion-card data-testid="join-info-failed">
              <ion-item-divider color="warning">
                <ion-label>The invite could not be loaded</ion-label>
              </ion-item-divider>
              <ion-card-content>
                <p>
                  DataTug could not be reached. Check your connection and try
                  again.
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
                    <!-- join_eligibility changes no project or invite state, so its refusal leaves the invite pending. A join_project
                         refusal can come after the server claimed the invite, which spends it (datatug/backend#130),
                         and the page cannot tell which: its words hold for both. -->
                    <p role="status" data-testid="join-upgrade">
                      Joining needs a Pro plan: yours, or your friend's with
                      room for one more collaborator.
                      @if (refusedAtJoin()) {
                        You have not joined. Upgrade, then ask for a new invite
                        link if this one no longer works.
                      } @else {
                        Nothing has changed, and your invite stays valid after
                        you upgrade.
                      }
                    </p>
                    @if (refused.upgradeUrl) {
                      <ion-button
                        data-testid="join-upgrade-link"
                        [href]="refused.upgradeUrl"
                        >Upgrade to Pro</ion-button
                      >
                    }
                  } @else if (refused.reason === 'invite_invalid') {
                    <p role="status" data-testid="join-invite-invalid">
                      This invite is no longer valid. Ask the person who invited
                      you for a new invite link.
                    </p>
                  } @else if (refused.reason === 'invite_attempts_exceeded') {
                    <p role="status" data-testid="join-attempts-exceeded">
                      This invite link has failed too many times on your
                      account. Try again tomorrow, or ask the person who invited
                      you for a new link.
                    </p>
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
                  <ion-button
                    data-testid="join-eligibility-retry"
                    fill="outline"
                    (click)="retryEligibility()"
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
  private readonly users = inject(SneatUserService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly spaceType: string;
  private readonly inviteID?: string;
  private readonly projectID?: string;
  private readonly pin?: string;

  protected readonly state = signal<JoinPageState>('loading');
  protected readonly info = signal<JoinInfo | undefined>(undefined);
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
  /** The refusal came from `join_project`, which may have spent the invite, not from the eligibility check. */
  protected readonly refusedAtJoin = computed(() => !!this.joinRefusal());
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
  /** Kept for the retry button: a retry must ask project_access before refusing, as the first attempt would have. */
  private membershipUnconfirmed = false;
  /** invite_invalid, while project_access could not confirm it. A retry asks only that: join_eligibility counts a PIN attempt. */
  private readonly unconfirmedRefusal = signal<JoinEligibility | undefined>(
    undefined,
  );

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
      }
    }
    if (!this.invite()) this.state.set('invalid');
    else this.loadInfo();

    effect(() => {
      const signedIn = this.signedIn();
      const info = this.info();
      untracked(() => {
        if (signedIn && info) this.checkMembership();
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
    const spaceID = this.info()?.spaceID;
    return invite && spaceID ? { ...invite, spaceID } : undefined;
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
      error: (error: unknown) => {
        const gone = isInviteGoneFailure(error);
        if (gone) forgetJoinInvite(invite.inviteID);
        this.state.set(gone ? 'invite-gone' : 'info-failed');
      },
    });
  }

  /** A member who opens the link again goes straight to the project; anyone else gets the eligibility check. */
  private checkMembership(): void {
    const invite = this.projectInvite();
    const uid = this.authState()?.user?.uid;
    if (!invite) return;
    this.eligibilityRead?.unsubscribe();
    const read = new Subscription();
    this.eligibilityRead = read;
    read.add(
      this.users.userState
        .pipe(
          first(
            (user) =>
              user.user?.uid === uid &&
              (user.userRecordStatus === 'ready' ||
                user.userRecordStatus === 'failed'),
          ),
          // A Space missing from a loaded user record is normally not this caller's, so project_access would only
          // refuse; an unread record proves nothing and still asks. The record can be stale, though. Then: someone who
          // joined through this invite gets Join, which resumes; the owner or a member from another invite gets
          // invite_invalid, and checkEligibility asks project_access before showing it.
          map(
            (user) =>
              user.userRecordStatus === 'failed' ||
              !!user.record?.spaces?.[invite.spaceID],
          ),
          timeout({ first: USER_RECORD_WAIT_MS, with: () => of(true) }),
          switchMap((maybeMember) =>
            maybeMember
              ? this.sharing
                  .projectAccess({
                    storeId: 'firestore',
                    spaceID: invite.spaceID,
                    projectId: invite.projectID,
                  })
                  .pipe(
                    map(() => 'member' as const),
                    // An outage says nothing about membership: it must not let invite_invalid through unconfirmed.
                    catchError((error: unknown) =>
                      of(
                        isProjectAccessRefused(error)
                          ? ('denied' as const)
                          : ('unconfirmed' as const),
                      ),
                    ),
                  )
              : of('unconfirmed' as const),
          ),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe((membership) => {
          if (membership === 'member')
            this.openProject(invite.spaceID, invite.projectID);
          else this.checkEligibility(membership === 'unconfirmed');
        }),
    );
  }

  /** A spent or unknown invite, and the user record said "not a member": it may be stale, so ask before refusing. */
  private confirmNotMember(
    invite: IProjectInvite,
    refusal: JoinEligibility,
  ): void {
    this.eligibilityRead = this.sharing
      .projectAccess({
        storeId: 'firestore',
        spaceID: invite.spaceID,
        projectId: invite.projectID,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.openProject(invite.spaceID, invite.projectID),
        error: (error: unknown) => {
          if (isProjectAccessRefused(error))
            this.showEligibility(invite, refusal);
          else {
            this.unconfirmedRefusal.set(refusal);
            this.eligibilityFailed.set(true);
          }
        },
      });
  }

  /** The stored pin goes only when `invite_invalid` is actually shown: a stale record's member is still being asked. */
  private showEligibility(
    invite: IProjectInvite,
    eligibility: JoinEligibility,
  ): void {
    if (joinPageRefusal(eligibility)?.reason === 'invite_invalid')
      forgetJoinInvite(invite.inviteID);
    this.eligibility.set(eligibility);
  }

  private openProject(spaceID: string, projectID: string): void {
    const inviteID = this.inviteID;
    if (inviteID) forgetJoinInvite(inviteID);
    void this.router.navigateByUrl(
      projectUrl(
        { storeId: 'firestore', spaceID, projectId: projectID },
        'overview',
      ),
    );
  }

  protected retryEligibility(): void {
    const invite = this.projectInvite();
    const refusal = this.unconfirmedRefusal();
    if (invite && refusal) {
      this.unconfirmedRefusal.set(undefined);
      this.eligibilityFailed.set(false);
      this.confirmNotMember(invite, refusal);
      return;
    }
    this.checkEligibility(this.membershipUnconfirmed);
  }

  protected checkEligibility(membershipUnconfirmed = false): void {
    const invite = this.projectInvite();
    if (!invite) return;
    this.membershipUnconfirmed = membershipUnconfirmed;
    this.unconfirmedRefusal.set(undefined);
    this.eligibilityRead?.unsubscribe();
    this.eligibilityFailed.set(false);
    this.eligibility.set(undefined);
    this.eligibilityRead = this.sharing
      .joinEligibility(invite)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (eligibility) => {
          if (
            membershipUnconfirmed &&
            joinPageRefusal(eligibility)?.reason === 'invite_invalid'
          )
            this.confirmNotMember(invite, eligibility);
          else this.showEligibility(invite, eligibility);
        },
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
    // The pin stays out of the address: it is kept in localStorage across the round trip, and for the email link's new tab.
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
      next: (joined) => this.openProject(joined.spaceID, joined.projectID),
      error: (error: unknown) => {
        const refusal = joinPageRefusal(error);
        if (refusal) {
          if (refusal.reason === 'invite_invalid')
            forgetJoinInvite(invite.inviteID);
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
