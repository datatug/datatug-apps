import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { SneatUserService } from '@sneat/auth-core';
import {
  ContactRoleAssignmentComponent,
  SpaceRoleAssignmentComponent,
} from '@sneat/space-components';
import {
  IContactRoleAssignment,
  IContactRoleAssignmentPicker,
  IContactRoleAssignmentSavePort,
  ISpaceRoleAssignment,
  ISpaceRoleAssignmentSavePort,
} from '@sneat/space-models';
import {
  Subject,
  catchError,
  combineLatest,
  firstValueFrom,
  map,
  of,
  startWith,
  switchMap,
  takeUntil,
  tap,
} from 'rxjs';
import {
  IProjectRef,
  equalProjectRef,
  isSharedProjectRef,
} from '../core/project-context';
import { SharedProjectSummaryService } from '../services/project/shared-project-summary.service';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { projectPageHref } from '../nav/project-page-href';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { businessTeams, DatatugTeam } from './team-models';
import { teamMembershipStatus } from './team-membership-state';
import {
  SpaceAccessApiService,
  SpaceAccessCommand,
  SpaceAccessIntent,
  SpaceAccessPreview,
  SpaceAccessRole,
  SpaceAccessView,
  SpaceAccessContact,
  spaceAccessError,
  spaceAccessNeedsFreshPreview,
  spaceAccessBlockedReason,
} from './space-access-api.service';

interface AccessPageView {
  readonly status: 'loading' | 'signed-out' | 'error' | 'ready' | 'unsupported';
  readonly ref?: IProjectRef;
  readonly actor?: string;
  readonly data?: SpaceAccessView;
  readonly teams?: readonly DatatugTeam[];
  readonly error?: string;
}
interface Confirmation {
  readonly impact: SpaceAccessPreview;
  readonly command: SpaceAccessCommand;
  readonly title: string;
  readonly operationID: string;
  readonly generation: number;
}
class EditingCancelled extends Error {}
type ContactSaveRequest = Parameters<
  NonNullable<IContactRoleAssignmentSavePort['save']>
>[0];
type ContactPickerExclude = Parameters<
  IContactRoleAssignmentPicker['selectContact']
>[0]['exclude'];
type ContactRef = SpaceAccessContact['contactRef'];
type PickedContact = Omit<IContactRoleAssignment, 'roleIDs'>;
interface PendingSettlement<Row> {
  readonly command: SpaceAccessCommand;
  readonly generation: number;
  readonly resolve: (rows: readonly Row[]) => void;
  readonly reject: (error: unknown) => void;
  readonly after: readonly Row[];
}
const supportedRoleIDs = ['viewer', 'contributor', 'owner'] as const;
const isSupportedRole = (role: string): role is SpaceAccessRole =>
  (supportedRoleIDs as readonly string[]).includes(role);

@Component({
  selector: 'sneat-datatug-project-space-access-page',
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
    ContactRoleAssignmentComponent,
    SpaceRoleAssignmentComponent,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light"
        ><ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button
            [defaultHref]="teamsHref()" /></ion-buttons
        ><ion-title>Project team access</ion-title></ion-toolbar
      ></ion-header
    >
    <ion-content color="light"
      ><sneat-datatug-page-content>
        <ion-card
          ><ion-item-divider color="light"
            ><ion-label>Access through teams</ion-label></ion-item-divider
          >
          @switch (view().status) {
            @case ('loading') {
              <ion-card-content
                ><ion-spinner /> Checking current access…</ion-card-content
              >
            }
            @case ('signed-out') {
              <ion-card-content
                ><p>Sign in to see your current project access.</p>
                <ion-button routerLink="/login"
                  >Sign in</ion-button
                ></ion-card-content
              >
            }
            @case ('unsupported') {
              <ion-card-content
                >Access grants are supported for protected, Space-backed Cloud
                projects. This provider is unavailable for team
                access.</ion-card-content
              >
            }
            @case ('error') {
              <ion-card-content
                ><p role="alert">{{ view().error }}</p>
                <ion-button (click)="reload()"
                  >Reload access</ion-button
                ></ion-card-content
              >
            }
            @case ('ready') {
              <ion-card-content>
                <p>
                  Your effective roles:
                  {{
                    view().data?.effectiveRoles?.join(', ') ||
                      'No content access'
                  }}.
                </p>
                <p>
                  Organizing with Add team grants no content access. An explicit
                  confirmed role grant can admit current and future eligible
                  members, subject to current membership, plan, capacity and
                  source permissions.
                </p>
                @for (basis of view().data?.bases; track $index) {
                  <p>
                    Access basis: {{ basis.kind }} ·
                    {{ (basis.roles || []).join(', ') || 'List only' }} ·
                    {{ basis.state }}
                  </p>
                }
                @for (blocker of view().data?.blockers; track blocker.code) {
                  <p role="status">{{ blocker.message }}</p>
                }
                @if (!view().data?.canManage) {
                  <p>
                    Only a current effective project Owner can manage
                    assignments. Team administration alone grants no project
                    role.
                  </p>
                }
                @if (receipt()) {
                  <p role="status">
                    Access updated. Audit receipt: {{ receipt() }}
                  </p>
                }
              </ion-card-content>
              <ion-list aria-label="Current team grants">
                @for (row of grantRows(); track row.spaceID) {
                  <ion-item
                    ><ion-label class="ion-text-wrap"
                      >{{ row.title }}
                      <p>
                        {{
                          row.roleIDs.join(', ') ||
                            'List only — no content access'
                        }}
                        · {{ view().data?.spaces?.[row.spaceID]?.state }}
                      </p></ion-label
                    >
                    @if (view().data?.canManage) {
                      <ion-button
                        slot="end"
                        fill="clear"
                        [disabled]="processing()"
                        (click)="edit(row.spaceID)"
                        >Edit access</ion-button
                      ><ion-button
                        slot="end"
                        fill="clear"
                        [disabled]="processing() || row.roleIDs.length === 0"
                        (click)="readmit(row)"
                        >Readmit</ion-button
                      >
                    }
                  </ion-item>
                } @empty {
                  <ion-item
                    ><ion-label
                      >No team access grants or list-only
                      associations.</ion-label
                    ></ion-item
                  >
                }
              </ion-list>
              @if (view().data?.canManage) {
                <ion-card-content
                  ><ion-button [disabled]="processing()" (click)="edit('')"
                    >Grant team access</ion-button
                  ></ion-card-content
                >
              }
            }
          }
        </ion-card>
        @if (view().status === 'ready' && view().data?.canManage) {
          <ion-card
            ><ion-item-divider color="light"
              ><ion-label
                >Independent contact access</ion-label
              ></ion-item-divider
            >
            <ion-card-content
              ><p>
                Genuine direct roles and effective roles from other bases are
                separate. Changing a team grant preserves independent contact
                access.
              </p>
              <p>
                Direct roles can be edited here only for contacts in this
                project’s owning Space. Qualified contacts from another Space
                stay read-only; their effective roles and separate unlink or
                readmit actions remain visible.
              </p>
              <ion-button
                fill="clear"
                [disabled]="processing() || committing() || !!preview()"
                (click)="openContactEditor()"
                >Add direct contact</ion-button
              >
              @if (hiddenContactCount()) {
                <p>
                  {{ hiddenContactCount() }} contact names are unavailable under
                  your current directory permissions. No private identities are
                  shown.
                </p>
              }
            </ion-card-content>
            <ion-list>
              @for (
                contact of visibleContacts();
                track contact.contactRef.spaceID +
                  '/' +
                  contact.contactRef.contactID
              ) {
                <ion-item
                  ><ion-label class="ion-text-wrap"
                    >{{ contact.title }}
                    <p>
                      Direct roles:
                      {{ (contact.roles || []).join(', ') || 'None' }}.
                      Effective roles:
                      {{ (contact.effectiveRoles || []).join(', ') || 'None' }}.
                      {{ contact.state }}
                    </p>
                    @if (contact.blockedReason) {
                      <p>{{ blockedReason(contact.blockedReason) }}</p>
                    }
                    @if (isOwningContact(contact)) {
                      <p>
                        Editing here changes only this contact’s direct roles
                        after an impact preview and explicit confirmation. It
                        does not materialize inherited Space roles.
                      </p>
                    } @else {
                      <p>
                        This qualified contact belongs to another Space, so its
                        direct roles are read-only here. Unlink and readmit are
                        separate confirmed actions.
                      </p>
                    }
                  </ion-label>
                  @if (isOwningContact(contact)) {
                    <ion-button
                      slot="end"
                      fill="clear"
                      [disabled]="processing() || committing() || !!preview()"
                      (click)="openContactEditor(contact)"
                      >Edit direct roles</ion-button
                    >
                  }
                  <ion-button
                    slot="end"
                    fill="clear"
                    [disabled]="processing()"
                    (click)="contactAction(contact, 'unlink_contact')"
                    >Unlink contact</ion-button
                  >
                  <ion-button
                    slot="end"
                    fill="clear"
                    [disabled]="processing()"
                    (click)="contactAction(contact, 'readmit_contact')"
                    >Readmit contact</ion-button
                  >
                </ion-item>
              }
            </ion-list>
          </ion-card>
        }
        @if (editing() && view().status === 'ready' && view().data?.canManage) {
          <ion-card
            ><ion-item-divider color="light"
              ><ion-label>{{
                selectedID() ? 'Edit team roles' : 'Choose a team and roles'
              }}</ion-label></ion-item-divider
            >
            <ion-card-content>
              <p>
                Viewer is the default for a new grant. Clear all roles to retain
                list-only organization; Remove explicitly unlinks this team.
                Owner can manage all project assignments.
              </p>
              <sneat-space-role-assignment
                [target]="target()"
                [space]="owningSpace()"
                [assignments]="editorRows()"
                [options]="options()"
                [roles]="roles"
                [defaultRoleIDs]="defaultRoles"
                [readonly]="false"
                [busy]="processing() || committing()"
                [savePort]="savePort()"
              />
              <ion-button
                fill="clear"
                [disabled]="processing()"
                (click)="closeEditor()"
                >Close editor</ion-button
              >
            </ion-card-content>
          </ion-card>
        }
        @if (
          contactEditing() && view().status === 'ready' && view().data?.canManage
        ) {
          <ion-card
            ><ion-item-divider color="light"
              ><ion-label>{{
                contactEditorRef()
                  ? 'Edit direct contact roles'
                  : 'Add a direct contact'
              }}</ion-label></ion-item-divider
            >
            <ion-card-content>
              <p>
                Change one directory-visible contact from this project’s owning
                Space at a time. Select roles and press Save, then confirm the
                server impact preview. Nothing is saved from selection alone.
              </p>
              <p>
                Removing the contact row clears only its direct roles. Use
                Unlink contact for the separate action that also suppresses
                inherited admissions.
              </p>
              <sneat-contact-role-assignment
                endpointKind="contact"
                [target]="target()"
                [space]="owningSpace()"
                [assignments]="contactEditorRows()"
                [roles]="roles"
                [defaultRoleIDs]="defaultRoles"
                roleDirection="rolesOfItem"
                [readonly]="contactEditorReadonly()"
                [busy]="processing() || committing()"
                [savePort]="contactSavePort()"
                [picker]="contactPicker()"
              />
              @if (selectingContact()) {
                <ion-list aria-label="Choose a directory-visible contact">
                  @for (
                    contact of pickerOptions();
                    track contact.contactRef.spaceID +
                      '/' +
                      contact.contactRef.contactID
                  ) {
                    <ion-item
                      ><ion-label>{{ contact.title }}</ion-label
                      ><ion-button
                        slot="end"
                        (click)="chooseContact(contact)"
                        >Choose {{ contact.title }}</ion-button
                      ></ion-item
                    >
                  } @empty {
                    <ion-item
                      ><ion-label
                        >No directory-visible contacts remain in this
                        Space.</ion-label
                      ></ion-item
                    >
                  }
                </ion-list>
                <ion-button fill="clear" (click)="cancelContactPicker()"
                  >Cancel selection</ion-button
                >
              }
              <ion-button
                fill="clear"
                [disabled]="processing() || committing()"
                (click)="closeContactEditor()"
                >Close editor</ion-button
              >
            </ion-card-content>
          </ion-card>
        }
        @if (preview(); as confirmation) {
          <ion-card
            ><ion-item-divider color="light"
              ><ion-label
                >Confirm current access impact</ion-label
              ></ion-item-divider
            >
            <ion-card-content>
              <p>
                Project {{ view().ref?.projectId }} · {{ confirmation.title }} ·
                {{
                  (confirmation.impact.roles || []).join(', ') ||
                    'No access roles'
                }}.
              </p>
              @if (confirmation.impact.ownerWarning) {
                <p role="alert">
                  Owner lets eligible members manage project assignments,
                  including other Owners.
                </p>
              }
              <p>
                Eligible: {{ confirmation.impact.counts.eligible }}. Admitted:
                {{ confirmation.impact.counts.admitted }}. Blocked:
                {{ confirmation.impact.counts.blocked }}. Newly admitted
                distinct contacts: {{ confirmation.impact.counts.newContacts }}.
              </p>
              <p>
                Reserved contacts: {{ confirmation.impact.counts.reserved }} /
                {{ confirmation.impact.counts.contactLimit }}. Supported atomic
                cohort limit: {{ confirmation.impact.counts.maxCohort }}.
                Payer/plan: {{ confirmation.impact.payerKind }}.
              </p>
              <p>{{ confirmation.impact.sourceCaveat }}</p>
              <p>
                Eligible future members may inherit only after current admission
                checks. Project roles grant no database credential, OAuth scope
                or source permission.
              </p>
              <p>Preview expires: {{ confirmation.impact.expiresAt }}.</p>
              @for (
                blocker of confirmation.impact.blockers;
                track blocker.code
              ) {
                <p role="alert">{{ blocker.message }}</p>
              }
              @if (commitError()) {
                <p role="alert">{{ commitError() }}</p>
              }
              <ion-button
                expand="block"
                [disabled]="
                  committing() ||
                  needsFreshPreview() ||
                  (confirmation.impact.blockers || []).length > 0
                "
                (click)="confirm()"
                >{{ confirmationLabel() }}</ion-button
              >
              @if (needsFreshPreview()) {
                <ion-button
                  expand="block"
                  [disabled]="committing()"
                  (click)="refreshPreview()"
                  >Request fresh preview</ion-button
                >
              }
              <ion-button
                fill="clear"
                [disabled]="committing()"
                (click)="cancelPreview()"
                >Back to editing</ion-button
              >
            </ion-card-content>
          </ion-card>
        }
        @if (actionError()) {
          <p role="alert">{{ actionError() }}</p>
        }
      </sneat-datatug-page-content></ion-content
    >
  `,
})
export class ProjectSpaceAccessPageComponent implements OnDestroy {
  private readonly api = inject(SpaceAccessApiService);
  private readonly summaries = inject(SharedProjectSummaryService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyed = new Subject<void>();
  private readonly contextChanged = new Subject<void>();
  private readonly refresh = new Subject<void>();
  private generation = 0;
  private previewSequence = 0;
  private settle?: PendingSettlement<ISpaceRoleAssignment>;
  private contactSettle?: PendingSettlement<IContactRoleAssignment>;
  private pickerResolve?: (contact: PickedContact | undefined) => void;
  protected readonly view = signal<AccessPageView>({ status: 'loading' });
  protected readonly editing = signal(false);
  protected readonly selectedID = signal('');
  protected readonly contactEditing = signal(false);
  protected readonly contactEditorRef = signal<ContactRef | undefined>(undefined);
  protected readonly selectingContact = signal(false);
  protected readonly pickerOptions = signal<readonly SpaceAccessContact[]>([]);
  protected readonly processing = signal(false);
  protected readonly committing = signal(false);
  protected readonly preview = signal<Confirmation | undefined>(undefined);
  protected readonly commitError = signal('');
  protected readonly actionError = signal('');
  protected readonly needsFreshPreview = signal(false);
  protected readonly receipt = signal('');
  protected readonly blockedReason = spaceAccessBlockedReason;
  protected readonly roles = [
    { id: 'viewer', label: 'Viewer' },
    { id: 'contributor', label: 'Contributor' },
    { id: 'owner', label: 'Owner' },
  ];
  protected readonly defaultRoles = ['viewer'];
  protected readonly target = computed(() => {
    const ref = this.view().ref;
    return ref?.spaceID
      ? {
          spaceID: ref.spaceID,
          module: 'datatug',
          collection: 'projects',
          itemID: ref.projectId,
        }
      : undefined;
  });
  protected readonly owningSpace = computed(() => ({
    id: this.view().ref?.spaceID || '',
  }));
  protected readonly grantRows = computed<readonly ISpaceRoleAssignment[]>(() =>
    Object.entries(this.view().data?.spaces ?? {}).map(([spaceID, grant]) => ({
      spaceID,
      title:
        this.view().teams?.find((team) => team.id === spaceID)?.title ||
        'Space',
      roleIDs: grant.roles ?? [],
    })),
  );
  protected readonly editorRows = computed(() =>
    this.selectedID()
      ? this.grantRows().filter((row) => row.spaceID === this.selectedID())
      : [],
  );
  protected readonly options = computed(
    () =>
      this.view()
        .teams?.filter((team) => !this.view().data?.spaces?.[team.id])
        .map((team) => ({ spaceID: team.id, title: team.title })) ?? [],
  );
  protected readonly savePort = computed<ISpaceRoleAssignmentSavePort>(() => {
    const captured = this.view();
    const generation = this.generation;
    return {
      errorMessage: (error) =>
        error instanceof EditingCancelled
          ? 'Confirmation cancelled. Your selected roles are retained.'
          : spaceAccessError(error),
      save: (request) =>
        this.prepareRows(captured, generation, request.before, request.after),
    };
  });
  protected readonly contactEditorRows = computed<
    readonly IContactRoleAssignment[]
  >(() => {
    const selected = this.contactEditorRef();
    if (!selected) return [];
    const contact = this.visibleContacts().find(
      (candidate) => this.sameContact(candidate.contactRef, selected),
    );
    if (!contact?.title?.trim()) return [];
    return [
      {
        contact: this.contactItem(selected),
        title: contact.title.trim(),
        roleIDs: this.normalizeRoles(contact.roles),
      },
    ];
  });
  protected readonly contactEditorReadonly = computed(() =>
    this.contactEditorRows().some((row) =>
      row.roleIDs.some((role) => !isSupportedRole(role)),
    ),
  );
  protected readonly contactSavePort =
    computed<IContactRoleAssignmentSavePort>(() => {
      const captured = this.view();
      const generation = this.generation;
      return {
        errorMessage: (error) =>
          error instanceof EditingCancelled
            ? 'Confirmation cancelled. Your selected roles are retained.'
            : spaceAccessError(error),
        save: (request) =>
          this.prepareContactRows(captured, generation, request.changes),
      };
    });
  protected readonly contactPicker = computed<IContactRoleAssignmentPicker>(
    () => {
      const captured = this.view();
      const generation = this.generation;
      return {
        selectContact: (request) =>
          this.pickContact(captured, generation, request.space.id, request.exclude),
      };
    },
  );
  protected readonly visibleContacts = computed(
    () =>
      this.view().data?.contacts?.filter(
        (contact) => !!contact.title?.trim(),
      ) ?? [],
  );
  protected readonly hiddenContactCount = computed(
    () =>
      (this.view().data?.contacts?.length ?? 0) - this.visibleContacts().length,
  );
  protected readonly confirmationLabel = computed(() => {
    const intent = this.preview()?.command.intent;
    return intent === 'unlink_contact'
      ? 'Confirm contact unlink'
      : intent === 'readmit_contact'
        ? 'Confirm contact readmission'
        : intent === 'set_contact_roles'
          ? 'Confirm direct role change'
          : intent === 'unlink'
          ? 'Confirm unlink'
          : intent === 'clear_roles'
            ? 'Confirm clear access roles'
            : intent === 'readmit'
              ? 'Confirm readmission'
              : intent === 'link'
                ? 'Confirm list-only association'
                : 'Grant access';
  });

  constructor() {
    combineLatest([
      inject(SneatUserService).userState,
      new ProjectTracker(this.destroyed, this.route).projectRef,
      this.refresh.pipe(startWith(undefined)),
    ])
      .pipe(
        tap(() => this.resetContext()),
        switchMap(([state, ref]) => {
          const status = teamMembershipStatus(state);
          if (status !== 'ready')
            return of<AccessPageView>({
              status,
              ref,
              error:
                status === 'error'
                  ? 'Your account membership could not be verified. Reload access.'
                  : undefined,
            });
          if (!isSharedProjectRef(ref))
            return of<AccessPageView>({ status: 'unsupported', ref });
          const actor = state.user?.uid || '';
          const teams = businessTeams(state.record?.spaces);
          return this.api.state(actor, ref).pipe(
            map((data) => {
              if (!equalProjectRef(ref, data.projectRef))
                throw new Error('Invalid access identity');
              return {
                status: 'ready',
                ref,
                actor,
                data,
                teams,
              } as AccessPageView;
            }),
            startWith<AccessPageView>({ status: 'loading', ref }),
            catchError((error) =>
              of<AccessPageView>({
                status: 'error',
                ref,
                error: spaceAccessError(error),
              }),
            ),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((view) => this.view.set(view));
  }
  private resetContext(): void {
    this.generation++;
    this.previewSequence++;
    this.contextChanged.next();
    this.settle?.reject(new EditingCancelled());
    this.settle = undefined;
    this.contactSettle?.reject(new EditingCancelled());
    this.contactSettle = undefined;
    this.resolvePicker(undefined);
    this.editing.set(false);
    this.selectedID.set('');
    this.contactEditing.set(false);
    this.contactEditorRef.set(undefined);
    this.processing.set(false);
    this.committing.set(false);
    this.preview.set(undefined);
    this.commitError.set('');
    this.actionError.set('');
    this.needsFreshPreview.set(false);
    this.receipt.set('');
  }
  protected teamsHref(): string {
    return projectPageHref(this.view().ref, 'teams');
  }
  protected reload(): void {
    this.refresh.next();
  }
  protected edit(id: string): void {
    if (
      this.processing() ||
      this.committing() ||
      this.preview() ||
      !this.view().data?.canManage
    )
      return;
    this.resolvePicker(undefined);
    this.contactEditing.set(false);
    this.contactEditorRef.set(undefined);
    this.selectedID.set(id);
    this.editing.set(true);
    this.actionError.set('');
  }
  protected closeEditor(): void {
    if (!this.processing() && !this.committing()) this.editing.set(false);
  }
  protected openContactEditor(contact?: SpaceAccessContact): void {
    if (
      this.processing() ||
      this.committing() ||
      this.preview() ||
      !this.view().data?.canManage ||
      (contact && !this.isOwningContact(contact))
    )
      return;
    this.resolvePicker(undefined);
    this.editing.set(false);
    this.selectedID.set('');
    this.contactEditorRef.set(contact ? { ...contact.contactRef } : undefined);
    this.contactEditing.set(true);
    this.actionError.set('');
  }
  protected closeContactEditor(): void {
    if (this.processing() || this.committing()) return;
    this.resolvePicker(undefined);
    this.contactEditing.set(false);
    this.contactEditorRef.set(undefined);
  }
  protected isOwningContact(contact: SpaceAccessContact): boolean {
    return (
      !!this.view().ref?.spaceID &&
      contact.contactRef.spaceID === this.view().ref?.spaceID
    );
  }
  protected chooseContact(contact: SpaceAccessContact): void {
    if (!this.isOwningContact(contact) || !contact.title?.trim()) return;
    this.resolvePicker(this.pickedContact(contact));
  }
  protected cancelContactPicker(): void {
    this.resolvePicker(undefined);
  }
  private resolvePicker(contact: PickedContact | undefined): void {
    const resolve = this.pickerResolve;
    this.pickerResolve = undefined;
    this.selectingContact.set(false);
    this.pickerOptions.set([]);
    resolve?.(contact);
  }
  private pickedContact(contact: SpaceAccessContact): PickedContact {
    return {
      contact: this.contactItem(contact.contactRef),
      title: contact.title?.trim() || 'Contact',
    };
  }
  private sameContact(left: ContactRef, right: ContactRef): boolean {
    return (
      left.spaceID === right.spaceID && left.contactID === right.contactID
    );
  }
  private contactItem(ref: ContactRef) {
    return {
      spaceID: ref.spaceID,
      module: 'contactus' as const,
      collection: 'contacts' as const,
      itemID: ref.contactID,
    };
  }
  private normalizeRoles(roles: readonly string[]): string[] {
    return [...new Set(roles)].sort();
  }
  private requireSupportedRoles(roles: readonly string[]): SpaceAccessRole[] {
    return roles.map((role) => {
      if (!isSupportedRole(role)) throw new Error('Unknown roles');
      return role;
    });
  }
  private rolesFromChange(
    change: ContactSaveRequest['changes'][number],
    side: 'add' | 'remove',
  ): readonly string[] {
    return change[side]?.rolesOfItem ?? [];
  }
  private startPreview(): number {
    return ++this.previewSequence;
  }
  private previewIsCurrent(sequence: number): boolean {
    return sequence === this.previewSequence;
  }
  private async pickContact(
    view: AccessPageView,
    generation: number,
    spaceID: string,
    exclude: ContactPickerExclude,
  ): Promise<PickedContact | undefined> {
    if (
      !this.current(view, generation) ||
      !view.ref ||
      view.ref.spaceID !== spaceID
    )
      return undefined;
    const excluded = new Set<string>();
    for (const ref of exclude) {
      if (!ref.spaceID || !ref.itemID || ref.spaceID !== spaceID) {
        this.actionError.set(
          'Only contacts in this project’s owning Space can be selected.',
        );
        return undefined;
      }
      excluded.add(`${ref.spaceID}/${ref.itemID}`);
    }
    if (this.contactEditorRows().length || exclude.length) {
      this.actionError.set(
        'Only one direct contact can be edited at a time. Save or remove the current contact first.',
      );
      return undefined;
    }
    const options =
      view.data?.contacts?.filter(
        (contact) =>
          contact.contactRef.spaceID === spaceID &&
          !!contact.title?.trim() &&
          !excluded.has(
            `${contact.contactRef.spaceID}/${contact.contactRef.contactID}`,
          ),
      ) ?? [];
    if (!options.length) {
      this.actionError.set(
        'No directory-visible contacts in this project’s owning Space are available to assign.',
      );
      return undefined;
    }
    this.pickerOptions.set(options);
    this.selectingContact.set(true);
    return new Promise((resolve) => {
      this.pickerResolve = resolve;
    });
  }
  private current(view: AccessPageView, generation: number): boolean {
    return (
      generation === this.generation &&
      view.actor === this.view().actor &&
      equalProjectRef(view.ref, this.view().ref) &&
      !!this.view().data?.canManage
    );
  }
  private expectedGrantee(command: SpaceAccessCommand): string {
    // Contact commands send an empty granteeSpaceID plus an exact qualified
    // contactRef; the backend receipt identifies the contact's Space.
    return command.contactRef?.spaceID ?? command.granteeSpaceID;
  }
  private previewGranteeMatches(
    command: SpaceAccessCommand,
    granteeSpaceID: string,
  ): boolean {
    return (
      granteeSpaceID === command.granteeSpaceID ||
      (!!command.contactRef && granteeSpaceID === command.contactRef.spaceID)
    );
  }
  private async prepareRows(
    view: AccessPageView,
    generation: number,
    before: readonly ISpaceRoleAssignment[],
    after: readonly ISpaceRoleAssignment[],
  ): Promise<readonly ISpaceRoleAssignment[]> {
    if (this.processing() || this.committing() || this.preview())
      throw new Error('Another access change is in progress');
    if (
      !this.current(view, generation) ||
      !view.actor ||
      !view.ref ||
      before.length > 1 ||
      after.length > 1
    )
      throw new Error('Invalid assignment context');
    const row = after[0] || before[0];
    if (!row) return before;
    if (before[0] && after[0] && before[0].spaceID !== after[0].spaceID)
      throw new Error('Different Space');
    const roles = this.requireSupportedRoles(
      [...new Set(after[0]?.roleIDs ?? [])].sort(),
    );
    const intent: SpaceAccessIntent = !after.length
      ? 'unlink'
      : roles.length
        ? 'set_roles'
        : before.length
          ? 'clear_roles'
          : 'link';
    const command: SpaceAccessCommand = {
      projectRef: view.ref,
      granteeSpaceID: row.spaceID,
      intent,
      ...(intent === 'set_roles' ? { roles } : {}),
    };
    const sequence = this.startPreview();
    this.processing.set(true);
    this.actionError.set('');
    try {
      const loaded = await this.loadPreview(
        view,
        generation,
        sequence,
        command,
        row.title,
      );
      if (!loaded) throw new EditingCancelled();
    } catch (error) {
      if (
        this.current(view, generation) &&
        this.previewIsCurrent(sequence)
      )
        this.processing.set(false);
      throw error;
    }
    if (!this.current(view, generation)) throw new EditingCancelled();
    return new Promise((resolve, reject) => {
      this.settle = { command, generation, resolve, reject, after };
    });
  }
  private async prepareContactRows(
    view: AccessPageView,
    generation: number,
    changes: ContactSaveRequest['changes'],
  ): Promise<readonly IContactRoleAssignment[]> {
    if (this.processing() || this.committing() || this.preview())
      throw new Error('Another access change is in progress');
    if (
      !this.current(view, generation) ||
      !view.actor ||
      !view.ref ||
      !changes.length
    )
      throw new Error('Invalid contact assignment context');
    const owningSpaceID = view.ref.spaceID;
    if (!owningSpaceID)
      throw new Error('Invalid contact assignment context');
    const refs = new Map<string, ContactRef>();
    for (const change of changes) {
      const ref = change.itemRef;
      const refSpaceID = ref?.spaceID;
      if (
        !ref ||
        !refSpaceID ||
        refSpaceID !== owningSpaceID ||
        ref.module !== 'contactus' ||
        ref.collection !== 'contacts' ||
        !ref.itemID ||
        /[@/]/.test(ref.itemID) ||
        ref.subPath
      )
        throw new Error('Invalid contact assignment');
      refs.set(`${refSpaceID}/${ref.itemID}`, {
        spaceID: refSpaceID,
        contactID: ref.itemID,
      });
    }
    if (refs.size !== 1)
      throw new Error('Edit one directory-visible contact at a time');
    const contactRef = [...refs.values()][0];
    const contact = (view.data?.contacts ?? []).find(
      (candidate) =>
        this.sameContact(candidate.contactRef, contactRef) &&
        !!candidate.title?.trim(),
    );
    if (!contact) throw new Error('Contact is not visible or not authorized');
    const intended = new Set<SpaceAccessRole>(
      this.requireSupportedRoles(this.normalizeRoles(contact.roles)),
    );
    for (const change of changes) {
      for (const role of this.rolesFromChange(change, 'add')) {
        if (!isSupportedRole(role)) throw new Error('Unknown roles');
        intended.add(role);
      }
      for (const role of this.rolesFromChange(change, 'remove')) {
        if (!isSupportedRole(role)) throw new Error('Unknown roles');
        intended.delete(role);
      }
    }
    const roles = [...intended].sort();
    const title = contact.title?.trim() || 'Contact';
    const command: SpaceAccessCommand = {
      projectRef: view.ref,
      granteeSpaceID: '',
      intent: 'set_contact_roles',
      roles,
      contactRef: { ...contactRef },
    };
    const sequence = this.startPreview();
    this.processing.set(true);
    this.actionError.set('');
    try {
      const loaded = await this.loadPreview(
        view,
        generation,
        sequence,
        command,
        title,
      );
      if (!loaded) throw new EditingCancelled();
    } catch (error) {
      if (
        this.current(view, generation) &&
        this.previewIsCurrent(sequence)
      )
        this.processing.set(false);
      throw error;
    }
    if (!this.current(view, generation)) throw new EditingCancelled();
    return new Promise((resolve, reject) => {
      this.contactSettle = {
        command,
        generation,
        resolve,
        reject,
        after: roles.length
          ? [
              {
                contact: this.contactItem(contactRef),
                title,
                roleIDs: roles,
              },
            ]
          : [],
      };
    });
  }
  private async loadPreview(
    view: AccessPageView,
    generation: number,
    sequence: number,
    command: SpaceAccessCommand,
    title: string,
  ): Promise<boolean> {
    const actor = view.actor;
    if (!actor || !view.ref) throw new EditingCancelled();
    let impact: SpaceAccessPreview;
    try {
      impact = await firstValueFrom(
        this.api
          .preview(actor, command)
          .pipe(takeUntil(this.contextChanged), takeUntil(this.destroyed)),
      );
    } catch (error) {
      if (
        this.current(view, generation) &&
        this.previewIsCurrent(sequence)
      )
        throw error;
      return false;
    }
    if (!this.previewIsCurrent(sequence) || !this.current(view, generation))
      return false;
    if (
      !this.previewGranteeMatches(command, impact.granteeSpaceID) ||
      impact.intent !== command.intent ||
      !impact.previewID ||
      JSON.stringify([...(impact.roles || [])].sort()) !==
        JSON.stringify(
          [
            ...(command.roles ||
              (['readmit', 'readmit_contact'].includes(command.intent)
                ? impact.roles || []
                : [])),
          ].sort(),
        )
    )
      throw new Error('Invalid preview');
    this.preview.set({
      impact,
      command,
      title,
      operationID: crypto.randomUUID(),
      generation,
    });
    this.commitError.set('');
    this.needsFreshPreview.set(false);
    return true;
  }
  protected async contactAction(
    contact: SpaceAccessContact,
    intent: 'unlink_contact' | 'readmit_contact',
  ): Promise<void> {
    const view = this.view(),
      generation = this.generation;
    if (
      this.processing() ||
      this.committing() ||
      this.preview() ||
      !view.ref ||
      !view.actor ||
      !view.data?.canManage ||
      !contact.title?.trim() ||
      !this.visibleContacts().includes(contact)
    )
      return;
    const sequence = this.startPreview();
    this.processing.set(true);
    this.actionError.set('');
    try {
      const loaded = await this.loadPreview(
        view,
        generation,
        sequence,
        {
          projectRef: view.ref,
          granteeSpaceID: '',
          intent,
          contactRef: { ...contact.contactRef },
        },
        contact.title,
      );
      if (
        !loaded &&
        this.current(view, generation) &&
        this.previewIsCurrent(sequence)
      )
        this.processing.set(false);
    } catch (error) {
      if (
        this.current(view, generation) &&
        this.previewIsCurrent(sequence)
      ) {
        this.processing.set(false);
        this.actionError.set(spaceAccessError(error));
      }
    }
  }
  protected async readmit(row: ISpaceRoleAssignment): Promise<void> {
    const view = this.view(),
      generation = this.generation;
    if (
      this.processing() ||
      this.committing() ||
      this.preview() ||
      !view.data?.canManage ||
      !view.ref ||
      !view.actor
    )
      return;
    const sequence = this.startPreview();
    this.processing.set(true);
    this.actionError.set('');
    try {
      const loaded = await this.loadPreview(
        view,
        generation,
        sequence,
        {
          projectRef: view.ref,
          granteeSpaceID: row.spaceID,
          intent: 'readmit',
        },
        row.title,
      );
      if (
        !loaded &&
        this.current(view, generation) &&
        this.previewIsCurrent(sequence)
      )
        this.processing.set(false);
    } catch (error) {
      if (
        this.current(view, generation) &&
        this.previewIsCurrent(sequence)
      ) {
        this.processing.set(false);
        this.actionError.set(spaceAccessError(error));
      }
    }
  }
  protected cancelPreview(): void {
    if (this.committing()) return;
    this.previewSequence++;
    this.preview.set(undefined);
    this.processing.set(false);
    this.settle?.reject(new EditingCancelled());
    this.settle = undefined;
    this.contactSettle?.reject(new EditingCancelled());
    this.contactSettle = undefined;
    this.commitError.set('');
  }
  protected async refreshPreview(): Promise<void> {
    const confirmation = this.preview(),
      view = this.view();
    if (!confirmation || this.committing()) return;
    const sequence = this.startPreview();
    try {
      await this.loadPreview(
        view,
        confirmation.generation,
        sequence,
        confirmation.command,
        confirmation.title,
      );
    } catch (error) {
      if (
        this.current(view, confirmation.generation) &&
        this.previewIsCurrent(sequence)
      )
        this.commitError.set(spaceAccessError(error));
    }
  }
  protected async confirm(): Promise<void> {
    const confirmation = this.preview(),
      view = this.view();
    if (
      !confirmation ||
      this.committing() ||
      this.needsFreshPreview() ||
      (confirmation.impact.blockers || []).length ||
      !view.ref ||
      !view.actor ||
      !this.current(view, confirmation.generation)
    )
      return;
    if (
      !Number.isFinite(Date.parse(confirmation.impact.expiresAt)) ||
      Date.parse(confirmation.impact.expiresAt) <= Date.now()
    ) {
      this.commitError.set(
        'This preview expired. Request a fresh preview and confirm again.',
      );
      this.needsFreshPreview.set(true);
      return;
    }
    this.committing.set(true);
    this.commitError.set('');
    try {
      const result = await firstValueFrom(
        this.api
          .commit(
            view.actor,
            view.ref,
            confirmation.impact.previewID,
            confirmation.operationID,
          )
          .pipe(takeUntil(this.contextChanged), takeUntil(this.destroyed)),
      );
      if (!this.current(view, confirmation.generation)) return;
      if (
        result.granteeSpaceID !==
          this.expectedGrantee(confirmation.command) ||
        !result.auditReceipt
      )
        throw new Error('Invalid commit receipt');
      const settled = this.settle;
      if (
        settled &&
        settled.command === confirmation.command &&
        settled.generation === confirmation.generation
      ) {
        this.settle = undefined;
        settled.resolve(settled.after);
      }
      const contactSettled = this.contactSettle;
      if (
        contactSettled &&
        contactSettled.command === confirmation.command &&
        contactSettled.generation === confirmation.generation
      ) {
        this.contactSettle = undefined;
        contactSettled.resolve(contactSettled.after);
      }
      this.summaries.invalidate(view.ref);
      this.refresh.next();
      this.receipt.set(result.auditReceipt);
    } catch (error) {
      if (this.current(view, confirmation.generation)) {
        this.commitError.set(spaceAccessError(error));
        this.needsFreshPreview.set(spaceAccessNeedsFreshPreview(error));
      }
    } finally {
      if (this.current(view, confirmation.generation))
        this.committing.set(false);
    }
  }
  ngOnDestroy(): void {
    this.resetContext();
    this.destroyed.next();
    this.destroyed.complete();
    this.contextChanged.complete();
  }
}
