import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonSkeletonText,
} from '@ionic/angular';
import { SneatAuthStateService } from '@sneat/auth-core';
import { newRandomId } from '@sneat/random';
import { Subscription } from 'rxjs';
import { IProjectRef, isSharedProjectRef } from '../core/project-context';
import { ErrorStateComponent } from '../components/error-state/error-state.component';
import {
  ICreateProjectInviteResponse,
  IProjectAccess,
  InviteRole,
  ProjectSharingService,
  inviteMessage,
  pendingInviteReason,
  roleLabel,
} from './project-sharing.service';

/**
 * The Share view of a DataTug Cloud Space project (journey REQ share-with-a-friend): the owner creates an invite
 * link with a role (Viewer by default) and copies it, and sees members and pending invites with the reason each
 * invite is waiting. Email invites are Later, so only the link channel is offered. Used by the `share` page; it
 * holds no page chrome, so it can also sit in a sheet.
 */
@Component({
  selector: 'sneat-datatug-project-share',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ErrorStateComponent,
    IonButton,
    IonCard,
    IonCardContent,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonNote,
    IonSegment,
    IonSegmentButton,
    IonSkeletonText,
  ],
  styles: `
    .invite-link {
      display: block;
      width: 100%;
      margin: 8px 0;
      padding: 8px;
      font-family: var(--ion-font-family-monospace, monospace);
      font-size: 0.85rem;
      word-break: break-all;
      user-select: all;
      border: 1px solid var(--ion-color-light-shade, #ddd);
      border-radius: 6px;
      background: var(--ion-background-color, #fff);
    }
    .invite-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .invite-status {
      margin: 4px 0 0;
      font-size: 0.85rem;
      color: var(--ion-color-medium);
    }
  `,
  template: `
    <ion-card data-testid="project-share-invite">
      <ion-item-divider color="light">
        <ion-label>Invite a friend</ion-label>
      </ion-item-divider>
      <ion-card-content>
        @if (canInvite()) {
          <ion-segment
            aria-label="Role for the invited friend"
            data-testid="project-share-role"
            [value]="role()"
            (ionChange)="selectRole($event.detail.value)"
          >
            @for (option of roleOptions; track option.id) {
              <ion-segment-button [value]="option.id" [attr.value]="option.id">
                <ion-label>{{ option.label }}</ion-label>
              </ion-segment-button>
            }
          </ion-segment>
          <p class="invite-status">{{ roleHint() }}</p>
          @if (invite(); as created) {
            <code class="invite-link" data-testid="project-share-link">{{
              created.joinUrl
            }}</code>
            <div class="invite-actions">
              <ion-button
                size="small"
                data-testid="project-share-copy-link"
                (click)="copy(created.joinUrl, 'Invite link copied.')"
                >Copy invite link</ion-button
              >
              <ion-button
                size="small"
                fill="outline"
                data-testid="project-share-copy-message"
                (click)="copy(message(created), 'Invite message copied.')"
                >Copy invite message</ion-button
              >
              <ion-button size="small" fill="clear" (click)="newInvite()"
                >New invite</ion-button
              >
            </div>
          } @else {
            <ion-button
              data-testid="project-share-create-link"
              [disabled]="creating()"
              (click)="createInvite()"
              >{{ creating() ? 'Creating…' : 'Create invite link' }}</ion-button
            >
          }
          @if (status(); as text) {
            <p class="invite-status" role="status">{{ text }}</p>
          }
          @if (createFailure(); as failure) {
            <sneat-datatug-error-state
              compact
              what="the invite link"
              [error]="failure"
              (retry)="createInvite()"
            />
          }
          <p class="invite-status">
            Anyone with the link can ask to join. Joining needs Pro: yours or
            your friend's.
          </p>
        } @else if (access(); as current) {
          <p role="status" data-testid="project-share-not-owner">
            You are a {{ roleText(current.you) }} of this project. Only its
            owner can invite people and see who has access.
          </p>
        } @else if (!supported()) {
          <p role="status" data-testid="project-share-unsupported">
            Sharing is for DataTug Cloud projects.
          </p>
        } @else if (!accessFailure()) {
          <ion-skeleton-text animated aria-label="Loading access" />
        }
      </ion-card-content>
    </ion-card>

    @if (accessFailure(); as failure) {
      <sneat-datatug-error-state
        what="who has access"
        [error]="failure"
        (retry)="reload()"
      />
    } @else if (access()?.you === 'owner') {
      <ion-card data-testid="project-share-access">
        <ion-item-divider color="light">
          <ion-label>People with access</ion-label>
        </ion-item-divider>
        <ion-list>
          @for (member of members(); track member.contactID) {
            <ion-item data-testid="project-share-member">
              <ion-label>{{ member.title || member.contactID }}</ion-label>
              <ion-note slot="end">{{ roleText(member.role) }}</ion-note>
            </ion-item>
          }
          @for (pending of pendingInvites(); track pending.inviteID) {
            <ion-item data-testid="project-share-pending">
              <ion-label>
                {{ pending.title || 'Invited friend' }}
                <p>{{ roleText(pending.role) }} · pending</p>
              </ion-label>
              <ion-note slot="end" data-testid="project-share-pending-reason">{{
                reason(pending.wouldJoin)
              }}</ion-note>
            </ion-item>
          }
          @if (!members().length && !pendingInvites().length) {
            <ion-item lines="none">
              <ion-label color="medium">Nobody else has access yet.</ion-label>
            </ion-item>
          }
        </ion-list>
      </ion-card>
    }
  `,
})
export class ProjectShareComponent {
  private readonly sharing = inject(ProjectSharingService);
  private readonly auth = inject(SneatAuthStateService);

  readonly projectRef = input<IProjectRef | undefined>();
  /** The project title for the invite message; the project id when unknown. */
  readonly projectTitle = input<string | undefined>();

  protected readonly roleOptions = [
    { id: 'viewer', label: 'Viewer' },
    { id: 'contributor', label: 'Contributor' },
  ] as const;
  protected readonly role = signal<InviteRole>('viewer');
  protected readonly roleHint = computed(() =>
    this.role() === 'viewer'
      ? 'Viewers see the databases, queries and boards.'
      : 'Contributors can also save queries and boards.',
  );
  protected readonly access = signal<IProjectAccess | undefined>(undefined);
  protected readonly accessFailure = signal<unknown>(undefined);
  protected readonly invite = signal<ICreateProjectInviteResponse | undefined>(
    undefined,
  );
  protected readonly creating = signal(false);
  protected readonly createFailure = signal<unknown>(undefined);
  protected readonly status = signal<string | undefined>(undefined);
  protected readonly canInvite = computed(() => this.access()?.you === 'owner');
  /** Only a DataTug Cloud Space project has members and invites; any other project gets a plain note, no read. */
  protected readonly supported = computed(() => {
    const ref = this.projectRef();
    return !ref || isSharedProjectRef(ref);
  });
  protected readonly members = computed(() => this.access()?.members ?? []);
  protected readonly pendingInvites = computed(
    () => this.access()?.pending ?? [],
  );
  protected readonly reason = pendingInviteReason;
  protected readonly roleText = (role: string) => roleLabel(role).toLowerCase();

  private readonly authState = toSignal(this.auth.authState, {
    initialValue: undefined,
  });
  /** One id per invite: a retry after a failure resends it, so it never creates a second invite. */
  private operationId = newRandomId({ len: 12 });
  private accessRead?: Subscription;

  constructor() {
    effect(() => {
      const ref = this.projectRef();
      untracked(() => this.load(ref));
    });
  }

  protected reload(): void {
    this.load(this.projectRef());
  }

  /** `refresh` keeps the lists on screen while the new answer is on its way (after an invite is created). */
  private load(ref: IProjectRef | undefined, refresh = false): void {
    this.accessRead?.unsubscribe();
    if (!refresh) this.access.set(undefined);
    this.accessFailure.set(undefined);
    if (!ref || !isSharedProjectRef(ref)) return;
    this.accessRead = this.sharing.projectAccess(ref).subscribe({
      next: (access) => this.access.set(access),
      error: (error: unknown) => this.accessFailure.set(error),
    });
  }

  protected selectRole(value: unknown): void {
    if (value !== 'viewer' && value !== 'contributor') return;
    if (value === this.role()) return;
    this.role.set(value);
    this.newInvite();
  }

  protected newInvite(): void {
    this.invite.set(undefined);
    this.status.set(undefined);
    this.createFailure.set(undefined);
    this.operationId = newRandomId({ len: 12 });
  }

  protected createInvite(): void {
    const ref = this.projectRef();
    if (!ref || this.creating()) return;
    this.creating.set(true);
    this.createFailure.set(undefined);
    this.status.set(undefined);
    this.sharing.createInvite(ref, this.role(), this.operationId).subscribe({
      next: (created) => {
        this.creating.set(false);
        this.invite.set(created);
        this.load(this.projectRef(), true);
      },
      error: (error: unknown) => {
        this.creating.set(false);
        this.createFailure.set(error);
      },
    });
  }

  protected message(created: ICreateProjectInviteResponse): string {
    const user = this.authState()?.user;
    const ref = this.projectRef();
    return inviteMessage(
      user?.displayName || user?.email || undefined,
      this.projectTitle() || ref?.projectId || 'project',
      created.joinUrl,
    );
  }

  protected async copy(text: string, done: string): Promise<void> {
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard?.writeText) throw new Error('Clipboard unavailable');
      await clipboard.writeText(text);
      this.status.set(done);
    } catch {
      this.status.set('Copying is unavailable here; select the link above.');
    }
  }
}
