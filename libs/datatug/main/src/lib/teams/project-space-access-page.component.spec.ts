import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { ISneatUserState, SneatUserService } from '@sneat/auth-core';
import {
  ContactRoleAssignmentComponent,
  SpaceRoleAssignmentComponent,
} from '@sneat/space-components';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { SharedProjectSummaryService } from '../services/project/shared-project-summary.service';
import { ProjectSpaceAccessPageComponent } from './project-space-access-page.component';
import {
  SpaceAccessApiService,
  SpaceAccessCommit,
  SpaceAccessContact,
  SpaceAccessPreview,
  SpaceAccessView,
} from './space-access-api.service';

const ref = { storeId: 'firestore', spaceID: 'owning', projectId: 'project' };
const user = (uid = 'owner'): ISneatUserState =>
  ({
    status: 'authenticated',
    loadingPhase: 'ready',
    user: { uid },
    userRecordStatus: 'ready',
    record: {
      title: uid,
      spaces: {
        team: { title: 'Analytics', type: 'team' },
        other: { title: 'Company', type: 'company' },
        home: { title: 'Family', type: 'family' },
      },
    },
  }) as unknown as ISneatUserState;
const state = (overrides: Partial<SpaceAccessView> = {}): SpaceAccessView => ({
  projectRef: ref,
  spaces: {
    team: { roles: ['viewer'], generation: 1, revision: 1, state: 'active' },
  },
  effectiveRoles: ['owner'],
  bases: [
    { kind: 'space', spaceID: 'owner_team', roles: ['owner'], state: 'active' },
  ],
  canManage: true,
  recoveryQualified: true,
  blockers: [],
  ...overrides,
});
const counts = {
  eligible: 2,
  admitted: 2,
  blocked: 0,
  newContacts: 1,
  reserved: 3,
  contactLimit: 5,
  maxCohort: 20,
};
const impact = (
  overrides: Partial<SpaceAccessPreview> = {},
): SpaceAccessPreview => ({
  previewID: 'preview-one',
  expiresAt: new Date(Date.now() + 300_000).toISOString(),
  granteeSpaceID: 'team',
  roles: ['owner', 'viewer'],
  intent: 'set_roles',
  revisions: {
    project: 1,
    space: 1,
    authority: 'current',
    policy: 'datatug-space-access/1',
  },
  counts,
  blockers: [],
  payerKind: 'pro',
  sourceCaveat: 'Source access is still required.',
  ownerWarning: true,
  ...overrides,
});
const owningContact = (
  overrides: Partial<SpaceAccessContact> = {},
): SpaceAccessContact => ({
  contactRef: { spaceID: 'owning', contactID: 'person' },
  title: 'Owning member',
  roles: ['viewer'],
  effectiveRoles: ['viewer', 'contributor'],
  state: 'active',
  ...overrides,
});
interface Controls {
  edit(id: string): void;
  confirm(): Promise<void>;
  cancelPreview(): void;
  refreshPreview(): Promise<void>;
  readmit(row: {
    spaceID: string;
    title: string;
    roleIDs: string[];
  }): Promise<void>;
}

describe('Project team access deliberate Owner journey', () => {
  let users: BehaviorSubject<ISneatUserState>;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let current: Subject<SpaceAccessView>;
  let preview: Subject<SpaceAccessPreview>;
  let commit: Subject<SpaceAccessCommit>;
  let api: {
    state: ReturnType<typeof vi.fn>;
    preview: ReturnType<typeof vi.fn>;
    commit: ReturnType<typeof vi.fn>;
  };
  let invalidate: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    users = new BehaviorSubject(user());
    params = new BehaviorSubject(
      convertToParamMap({
        spaceId: 'owning',
        storeId: 'firestore',
        projectId: 'project',
      }),
    );
    current = new Subject();
    preview = new Subject();
    commit = new Subject();
    api = {
      state: vi.fn(() => current),
      preview: vi.fn(() => preview),
      commit: vi.fn(() => commit),
    };
    invalidate = vi.fn();
    TestBed.configureTestingModule({
      imports: [ProjectSpaceAccessPageComponent],
      providers: [
        provideRouter([]),
        { provide: SneatUserService, useValue: { userState: users } },
        { provide: SpaceAccessApiService, useValue: api },
        { provide: SharedProjectSummaryService, useValue: { invalidate } },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params,
            queryParamMap: of(convertToParamMap({})),
            snapshot: {
              paramMap: params.value,
              queryParamMap: convertToParamMap({}),
            },
          },
        },
      ],
    });
  });
  async function opened(data = state()) {
    const fixture = TestBed.createComponent(ProjectSpaceAccessPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    current.next(data);
    await fixture.whenStable();
    return fixture;
  }
  function controls(component: ProjectSpaceAccessPageComponent): Controls {
    return component as unknown as Controls;
  }
  function editor(
    fixture: Awaited<ReturnType<typeof opened>>,
  ): ContactRoleAssignmentComponent {
    return fixture.debugElement.query(
      By.directive(ContactRoleAssignmentComponent),
    ).componentInstance as ContactRoleAssignmentComponent;
  }
  async function selected(fixture: Awaited<ReturnType<typeof opened>>) {
    controls(fixture.componentInstance).edit('team');
    await fixture.whenStable();
    return editor(fixture);
  }
  function spaceEditor(
    fixture: Awaited<ReturnType<typeof opened>>,
  ): SpaceRoleAssignmentComponent {
    return fixture.debugElement.query(
      By.directive(SpaceRoleAssignmentComponent),
    ).componentInstance as SpaceRoleAssignmentComponent;
  }
  function directEditor(
    fixture: Awaited<ReturnType<typeof opened>>,
  ): ContactRoleAssignmentComponent {
    const component = fixture.debugElement
      .queryAll(By.directive(ContactRoleAssignmentComponent))
      .map((debug) => debug.componentInstance as ContactRoleAssignmentComponent)
      .find((component) => component.endpointKind() === 'contact');
    if (!component) throw new Error('Direct contact role editor is missing');
    return component;
  }
  function clickButton(root: HTMLElement, label: string): void {
    const button = [...root.querySelectorAll('ion-button')].find(
      (candidate) => candidate.textContent?.trim() === label,
    );
    expect(button).toBeTruthy();
    (button as HTMLElement).click();
  }
  function hasButton(root: HTMLElement, label: string): boolean {
    return [...root.querySelectorAll('ion-button')].some(
      (candidate) => candidate.textContent?.trim() === label,
    );
  }

  it('lets a Space-derived Owner preview roles as a set, confirms explicitly, and shows the audit receipt', async () => {
    const fixture = await opened();
    const root = fixture.nativeElement as HTMLElement;
    const assignment = await selected(fixture);
    assignment.setRole(assignment.draft()[0], 'owner', true);
    const saving = assignment.save();
    await fixture.whenStable();
    expect(api.preview).toHaveBeenCalledWith('owner', {
      projectRef: ref,
      granteeSpaceID: 'team',
      intent: 'set_roles',
      roles: ['owner', 'viewer'],
    });
    expect(api.commit).not.toHaveBeenCalled();
    preview.next(impact());
    await vi.waitFor(() =>
      expect(root.textContent).toContain('Confirm current access impact'),
    );
    await fixture.whenStable();
    expect(root.textContent).toContain('Owner lets eligible members manage');
    expect(root.textContent).toContain('Source access is still required');
    expect(root.textContent).toContain('Newly admitted distinct contacts: 1');
    const confirming = controls(fixture.componentInstance).confirm();
    expect(api.commit).toHaveBeenCalledWith(
      'owner',
      ref,
      'preview-one',
      expect.any(String),
    );
    commit.next({
      granteeSpaceID: 'team',
      generation: 2,
      revision: 2,
      admissionCounts: counts,
      auditReceipt: 'audit-one',
    });
    await confirming;
    await saving;
    current.next(
      state({
        spaces: {
          team: {
            roles: ['owner', 'viewer'],
            generation: 2,
            revision: 2,
            state: 'active',
          },
        },
      }),
    );
    await fixture.whenStable();
    expect(invalidate).toHaveBeenCalledWith(ref);
    expect(root.textContent).toContain('Audit receipt: audit-one');
  });

  it('retains a list-only association when all roles are cleared and uses unlink only for explicit row removal', async () => {
    const fixture = await opened();
    const assignment = await selected(fixture);
    assignment.setRole(assignment.draft()[0], 'viewer', false);
    const saving = assignment.save();
    await fixture.whenStable();
    expect(api.preview).toHaveBeenCalledWith('owner', {
      projectRef: ref,
      granteeSpaceID: 'team',
      intent: 'clear_roles',
    });
    preview.next(
      impact({ intent: 'clear_roles', roles: [], ownerWarning: false }),
    );
    await vi.waitFor(() =>
      expect(fixture.nativeElement.textContent).toContain(
        'Confirm current access impact',
      ),
    );
    await fixture.whenStable();
    controls(fixture.componentInstance).cancelPreview();
    await saving;
    await fixture.whenStable();
    expect(api.commit).not.toHaveBeenCalled();
    expect(assignment.draft()[0].roleIDs).toEqual([]);
    assignment.remove(assignment.draft()[0]);
    const removing = assignment.save();
    await fixture.whenStable();
    expect(api.preview).toHaveBeenLastCalledWith('owner', {
      projectRef: ref,
      granteeSpaceID: 'team',
      intent: 'unlink',
    });
    preview.next(impact({ intent: 'unlink', roles: [], ownerWarning: false }));
    await vi.waitFor(() =>
      expect(fixture.nativeElement.textContent).toContain(
        'Confirm current access impact',
      ),
    );
    await fixture.whenStable();
    controls(fixture.componentInstance).cancelPreview();
    await removing;
  });

  it('prevents team administrators without effective Owner from opening assignment controls', async () => {
    const fixture = await opened(
      state({
        canManage: false,
        effectiveRoles: ['viewer'],
        bases: [
          {
            kind: 'space',
            spaceID: 'team',
            roles: ['viewer'],
            state: 'active',
          },
        ],
      }),
    );
    expect(fixture.nativeElement.textContent).toContain(
      'Only a current effective project Owner',
    );
    controls(fixture.componentInstance).edit('team');
    await fixture.whenStable();
    expect(
      fixture.debugElement.query(By.directive(ContactRoleAssignmentComponent)),
    ).toBeNull();
    expect(api.preview).not.toHaveBeenCalled();
    expect(api.commit).not.toHaveBeenCalled();
  });

  it('blocks confirmation on server capacity/Owner blockers and keeps roles for editing', async () => {
    const fixture = await opened();
    const assignment = await selected(fixture);
    assignment.setRole(assignment.draft()[0], 'owner', true);
    const saving = assignment.save();
    preview.next(
      impact({
        blockers: [
          { code: 'last_owner', message: 'Keep another eligible Owner.' },
        ],
      }),
    );
    await fixture.whenStable();
    await controls(fixture.componentInstance).confirm();
    expect(api.commit).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Keep another eligible Owner',
    );
    controls(fixture.componentInstance).cancelPreview();
    await saving;
    expect(assignment.draft()[0].roleIDs).toEqual(['viewer', 'owner']);
  });

  it.each(['account', 'pending', 'signout', 'project'])(
    'discards an in-flight preview when %s context changes',
    async (mode) => {
      const fixture = await opened();
      const assignment = await selected(fixture);
      assignment.setRole(assignment.draft()[0], 'owner', true);
      const saving = assignment.save();
      await fixture.whenStable();
      if (mode === 'account') users.next(user('other'));
      if (mode === 'pending')
        users.next({
          ...user(),
          status: 'authenticating',
          loadingPhase: 'getting-token',
        });
      if (mode === 'signout')
        users.next({
          status: 'notAuthenticated',
          user: null,
        } as ISneatUserState);
      if (mode === 'project')
        params.next(
          convertToParamMap({
            spaceId: 'different_owner',
            storeId: 'firestore',
            projectId: 'different',
          }),
        );
      preview.next(impact());
      await saving;
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).not.toContain(
        'Confirm current access impact',
      );
      expect(api.commit).not.toHaveBeenCalled();
    },
  );

  it.each(['account', 'pending', 'signout', 'project'])(
    'discards an in-flight commit when %s context changes',
    async (mode) => {
      const fixture = await opened();
      const assignment = await selected(fixture);
      assignment.setRole(assignment.draft()[0], 'owner', true);
      const saving = assignment.save();
      preview.next(impact());
      await vi.waitFor(() =>
        expect(fixture.nativeElement.textContent).toContain(
          'Confirm current access impact',
        ),
      );
      const confirming = controls(fixture.componentInstance).confirm();
      expect(api.commit).toHaveBeenCalledTimes(1);
      if (mode === 'account') users.next(user('other'));
      if (mode === 'pending')
        users.next({
          ...user(),
          status: 'authenticating',
          loadingPhase: 'getting-token',
        });
      if (mode === 'signout')
        users.next({
          status: 'notAuthenticated',
          user: null,
        } as ISneatUserState);
      if (mode === 'project')
        params.next(
          convertToParamMap({
            spaceId: 'different',
            storeId: 'firestore',
            projectId: 'other',
          }),
        );
      commit.next({
        granteeSpaceID: 'team',
        generation: 2,
        revision: 2,
        admissionCounts: counts,
        auditReceipt: 'old-actor-receipt',
      });
      await confirming;
      await saving;
      await fixture.whenStable();
      expect(invalidate).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).not.toContain(
        'old-actor-receipt',
      );
      expect(fixture.nativeElement.textContent).not.toContain(
        'Confirm current access impact',
      );
    },
  );

  it('reuses the same operation ID after transient commit failure and requires a new preview after conflict', async () => {
    const fixture = await opened();
    const assignment = await selected(fixture);
    assignment.setRole(assignment.draft()[0], 'owner', true);
    const saving = assignment.save();
    preview.next(impact());
    await vi.waitFor(() =>
      expect(fixture.nativeElement.textContent).toContain(
        'Confirm current access impact',
      ),
    );
    await fixture.whenStable();
    const attempt = controls(fixture.componentInstance).confirm();
    commit.error(new HttpErrorResponse({ status: 503 }));
    await attempt;
    const again = new Subject<SpaceAccessCommit>();
    api.commit.mockReturnValueOnce(again);
    const retry = controls(fixture.componentInstance).confirm();
    again.error(
      new HttpErrorResponse({
        status: 409,
        error: { error: { code: 'preview_stale' } },
      }),
    );
    await retry;
    expect(api.commit.mock.calls[0][3]).toBe(api.commit.mock.calls[1][3]);
    await controls(fixture.componentInstance).confirm();
    expect(api.commit).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(fixture.nativeElement.textContent).toContain(
        'Request fresh preview',
      ),
    );
    controls(fixture.componentInstance).cancelPreview();
    await saving;
  });

  it.each([
    ['Unlink contact', 'unlink_contact'],
    ['Readmit contact', 'readmit_contact'],
  ] as const)(
    'previews %s for a directory-visible qualified contact without copying inherited roles',
    async (label, intent) => {
      const fixture = await opened(
        state({
          contacts: [
            {
              contactRef: { spaceID: 'directory', contactID: 'person' },
              title: 'Visible member',
              roles: [],
              effectiveRoles: ['viewer'],
              state: 'readmission_required',
            },
          ],
        }),
      );
      const root = fixture.nativeElement as HTMLElement;
      expect(root.textContent).toContain('Direct roles: None.');
      expect(root.textContent).toContain('Effective roles: viewer.');
      (
        [...root.querySelectorAll('ion-button')].find(
          (button) => button.textContent?.trim() === label,
        ) as HTMLElement
      ).click();
      expect(api.preview).toHaveBeenCalledExactlyOnceWith('owner', {
        projectRef: ref,
        granteeSpaceID: '',
        intent,
        contactRef: { spaceID: 'directory', contactID: 'person' },
      });
      preview.next(
        impact({
          granteeSpaceID: '',
          intent,
          roles: intent === 'readmit_contact' ? ['viewer'] : [],
        }),
      );
      await vi.waitFor(() =>
        expect(root.textContent).toContain('Confirm current access impact'),
      );
      expect(api.commit).not.toHaveBeenCalled();
      controls(fixture.componentInstance).cancelPreview();
      await fixture.whenStable();
      expect(root.textContent).not.toContain('Confirm current access impact');
    },
  );

  it.each([
    ['Unlink contact', 'unlink_contact'],
    ['Readmit contact', 'readmit_contact'],
  ] as const)(
    'accepts the backend qualified contact receipt when confirming %s',
    async (label, intent) => {
      const contact: SpaceAccessContact = {
        contactRef: { spaceID: 'directory', contactID: 'person' },
        title: 'Visible member',
        roles: [],
        effectiveRoles: ['viewer'],
        state: 'readmission_required',
      };
      const fixture = await opened(state({ contacts: [contact] }));
      const root = fixture.nativeElement as HTMLElement;
      clickButton(root, label);
      preview.next(
        impact({
          granteeSpaceID: '',
          intent,
          roles: intent === 'readmit_contact' ? ['viewer'] : [],
        }),
      );
      await vi.waitFor(() =>
        expect(root.textContent).toContain('Confirm current access impact'),
      );
      await fixture.whenStable();
      const confirming = controls(fixture.componentInstance).confirm();
      expect(api.commit).toHaveBeenCalledWith(
        'owner',
        ref,
        'preview-one',
        expect.any(String),
      );
      commit.next({
        granteeSpaceID: 'directory',
        generation: 2,
        revision: 3,
        admissionCounts: counts,
        auditReceipt: 'audit-contact',
      });
      await confirming;
      await fixture.whenStable();
      expect(invalidate).toHaveBeenCalledWith(ref);
      current.next(state({ contacts: [contact] }));
      await fixture.whenStable();
      expect(root.textContent).toContain('Audit receipt: audit-contact');
    },
  );

  it('rejects a contact receipt for a different qualified Space', async () => {
    const contact: SpaceAccessContact = {
      contactRef: { spaceID: 'directory', contactID: 'person' },
      title: 'Visible member',
      roles: [],
      effectiveRoles: ['viewer'],
      state: 'readmission_required',
    };
    const fixture = await opened(state({ contacts: [contact] }));
    const root = fixture.nativeElement as HTMLElement;
    clickButton(root, 'Unlink contact');
    preview.next(
      impact({ granteeSpaceID: '', intent: 'unlink_contact', roles: [] }),
    );
    await vi.waitFor(() =>
      expect(root.textContent).toContain('Confirm current access impact'),
    );
    await fixture.whenStable();
    const confirming = controls(fixture.componentInstance).confirm();
    commit.next({
      granteeSpaceID: 'another_space',
      generation: 2,
      revision: 3,
      admissionCounts: counts,
      auditReceipt: 'unsafe-receipt',
    });
    await confirming;
    await fixture.whenStable();
    expect(invalidate).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain('unsafe-receipt');
    expect(root.textContent).toContain('Access could not be updated');
    controls(fixture.componentInstance).cancelPreview();
  });

  it('previews the complete direct role set for an owning-Space contact and commits only after confirmation', async () => {
    const fixture = await opened(state({ contacts: [owningContact()] }));
    const root = fixture.nativeElement as HTMLElement;
    clickButton(root, 'Edit direct roles');
    await fixture.whenStable();
    const assignment = directEditor(fixture);
    expect(assignment.draft()).toHaveLength(1);
    expect(assignment.draft()[0].roleIDs).toEqual(['viewer']);
    assignment.setRole(assignment.draft()[0], 'owner', true);
    expect(api.preview).not.toHaveBeenCalled();
    const saving = assignment.save();
    await fixture.whenStable();
    expect(api.preview).toHaveBeenCalledWith('owner', {
      projectRef: ref,
      granteeSpaceID: '',
      intent: 'set_contact_roles',
      roles: ['owner', 'viewer'],
      contactRef: { spaceID: 'owning', contactID: 'person' },
    });
    expect(api.commit).not.toHaveBeenCalled();
    preview.next(
      impact({
        granteeSpaceID: '',
        intent: 'set_contact_roles',
        roles: ['owner', 'viewer'],
      }),
    );
    await vi.waitFor(() =>
      expect(root.textContent).toContain('Confirm current access impact'),
    );
    await fixture.whenStable();
    expect(root.textContent).toContain('Confirm direct role change');
    const confirming = controls(fixture.componentInstance).confirm();
    expect(api.commit).toHaveBeenCalledWith(
      'owner',
      ref,
      'preview-one',
      expect.any(String),
    );
    commit.next({
      granteeSpaceID: 'owning',
      generation: 2,
      revision: 3,
      admissionCounts: counts,
      auditReceipt: 'audit-direct',
    });
    await confirming;
    await saving;
    await fixture.whenStable();
    expect(invalidate).toHaveBeenCalledWith(ref);
    current.next(
      state({
        contacts: [owningContact({ roles: ['owner', 'viewer'] })],
      }),
    );
    await fixture.whenStable();
    expect(root.textContent).toContain('Audit receipt: audit-direct');
  });

  it('adds a directory-visible owning-Space contact through the picker only after explicit Save and confirmation', async () => {
    const contact = owningContact({
      contactRef: { spaceID: 'owning', contactID: 'new_person' },
      title: 'New member',
      roles: [],
      effectiveRoles: ['viewer'],
    });
    const fixture = await opened(state({ contacts: [contact] }));
    const root = fixture.nativeElement as HTMLElement;
    clickButton(root, 'Add direct contact');
    await fixture.whenStable();
    const assignment = directEditor(fixture);
    expect(assignment.draft()).toEqual([]);
    const adding = assignment.addContact();
    await fixture.whenStable();
    expect(root.textContent).toContain('Choose New member');
    clickButton(root, 'Choose New member');
    await adding;
    await fixture.whenStable();
    expect(assignment.draft()).toHaveLength(1);
    expect(assignment.draft()[0].roleIDs).toEqual(['viewer']);
    await assignment.addContact();
    await fixture.whenStable();
    expect(assignment.draft()).toHaveLength(1);
    expect(root.textContent).toContain(
      'Only one direct contact can be edited at a time',
    );
    expect(api.preview).not.toHaveBeenCalled();
    const saving = assignment.save();
    await fixture.whenStable();
    expect(api.preview).toHaveBeenCalledWith('owner', {
      projectRef: ref,
      granteeSpaceID: '',
      intent: 'set_contact_roles',
      roles: ['viewer'],
      contactRef: { spaceID: 'owning', contactID: 'new_person' },
    });
    preview.next(
      impact({
        granteeSpaceID: '',
        intent: 'set_contact_roles',
        roles: ['viewer'],
      }),
    );
    await vi.waitFor(() =>
      expect(root.textContent).toContain('Confirm current access impact'),
    );
    await fixture.whenStable();
    const confirming = controls(fixture.componentInstance).confirm();
    commit.next({
      granteeSpaceID: 'owning',
      generation: 2,
      revision: 3,
      admissionCounts: counts,
      auditReceipt: 'audit-new',
    });
    await confirming;
    await saving;
    await fixture.whenStable();
    expect(invalidate).toHaveBeenCalledWith(ref);
  });

  it('removes only the direct role basis with an empty set_contact_roles request', async () => {
    const fixture = await opened(
      state({ contacts: [owningContact({ roles: ['viewer'] })] }),
    );
    const root = fixture.nativeElement as HTMLElement;
    clickButton(root, 'Edit direct roles');
    await fixture.whenStable();
    const assignment = directEditor(fixture);
    assignment.remove(assignment.draft()[0]);
    const saving = assignment.save();
    await fixture.whenStable();
    expect(api.preview).toHaveBeenCalledWith('owner', {
      projectRef: ref,
      granteeSpaceID: '',
      intent: 'set_contact_roles',
      roles: [],
      contactRef: { spaceID: 'owning', contactID: 'person' },
    });
    expect(api.preview).not.toHaveBeenCalledWith(
      'owner',
      expect.objectContaining({ intent: 'unlink_contact' }),
    );
    preview.next(
      impact({
        granteeSpaceID: '',
        intent: 'set_contact_roles',
        roles: [],
      }),
    );
    await vi.waitFor(() =>
      expect(root.textContent).toContain('Confirm current access impact'),
    );
    await fixture.whenStable();
    const confirming = controls(fixture.componentInstance).confirm();
    commit.next({
      granteeSpaceID: 'owning',
      generation: 2,
      revision: 4,
      admissionCounts: counts,
      auditReceipt: 'audit-remove',
    });
    await confirming;
    await saving;
  });

  it('retains an unknown existing direct role, keeps the editor readonly, and never previews a known-role edit or removal', async () => {
    const fixture = await opened(
      state({
        contacts: [
          owningContact({
            roles: [
              'viewer',
              'future_role',
            ] as unknown as SpaceAccessContact['roles'],
          }),
        ],
      }),
    );
    const root = fixture.nativeElement as HTMLElement;
    clickButton(root, 'Edit direct roles');
    await fixture.whenStable();
    const assignment = directEditor(fixture);
    expect(assignment.draft()).toHaveLength(1);
    expect(assignment.draft()[0].roleIDs).toEqual(['future_role', 'viewer']);
    expect(assignment.readonly()).toBe(true);
    expect(assignment.hasUnknownRole(assignment.draft()[0])).toBe(true);
    assignment.setRole(assignment.draft()[0], 'contributor', true);
    assignment.remove(assignment.draft()[0]);
    expect(assignment.draft()[0].roleIDs).toEqual(['future_role', 'viewer']);
    await assignment.save();
    await fixture.whenStable();
    expect(api.preview).not.toHaveBeenCalled();
    expect(api.commit).not.toHaveBeenCalled();
  });

  it('keeps a cross-Space contact read-only and never links the broken legacy sharing page', async () => {
    const fixture = await opened(
      state({
        contacts: [
          {
            contactRef: { spaceID: 'directory', contactID: 'person' },
            title: 'Other member',
            roles: ['viewer'],
            effectiveRoles: ['viewer'],
            state: 'active',
          },
        ],
      }),
    );
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('belongs to another Space');
    expect(root.textContent).not.toContain('Manage direct contacts');
    expect(root.textContent).not.toContain(
      'Direct role editing stays in existing sharing',
    );
    expect(hasButton(root, 'Edit direct roles')).toBe(false);
    expect(
      [...root.querySelectorAll('a')]
        .map((anchor) => anchor.getAttribute('href'))
        .filter((href) => href === '/' || href?.endsWith('/share')),
    ).toEqual([]);
    expect(hasButton(root, 'Unlink contact')).toBe(true);
    expect(hasButton(root, 'Readmit contact')).toBe(true);
  });

  it('binds both shared editors to the parent busy state while a preview is pending', async () => {
    const fixture = await opened(state({ contacts: [owningContact()] }));
    const root = fixture.nativeElement as HTMLElement;
    const assignment = await selected(fixture);
    const grantEditor = spaceEditor(fixture);
    expect(grantEditor.busy()).toBe(false);
    assignment.setRole(assignment.draft()[0], 'owner', true);
    const saving = assignment.save();
    await fixture.whenStable();
    expect(grantEditor.busy()).toBe(true);
    controls(fixture.componentInstance).cancelPreview();
    preview.next(impact());
    await saving;
    await fixture.whenStable();
    expect(grantEditor.busy()).toBe(false);

    clickButton(root, 'Edit direct roles');
    await fixture.whenStable();
    const contactEditor = directEditor(fixture);
    expect(contactEditor.busy()).toBe(false);
    contactEditor.setRole(contactEditor.draft()[0], 'contributor', true);
    const directSaving = contactEditor.save();
    await fixture.whenStable();
    expect(contactEditor.busy()).toBe(true);
    controls(fixture.componentInstance).cancelPreview();
    preview.next(
      impact({
        granteeSpaceID: '',
        intent: 'set_contact_roles',
        roles: ['contributor', 'viewer'],
      }),
    );
    await directSaving;
    await fixture.whenStable();
    expect(contactEditor.busy()).toBe(false);
  });

  it('ignores a preview response that arrives after cancellation', async () => {
    const fixture = await opened();
    const root = fixture.nativeElement as HTMLElement;
    const assignment = await selected(fixture);
    const late = new Subject<SpaceAccessPreview>();
    api.preview.mockReturnValueOnce(late);
    assignment.setRole(assignment.draft()[0], 'owner', true);
    const saving = assignment.save();
    await fixture.whenStable();
    expect(api.preview).toHaveBeenCalledTimes(1);
    controls(fixture.componentInstance).cancelPreview();
    late.next(impact());
    await saving;
    await fixture.whenStable();
    expect(root.textContent).not.toContain('Confirm current access impact');
    expect(api.commit).not.toHaveBeenCalled();
  });

  it('keeps the newest refresh preview when an older response arrives last', async () => {
    const fixture = await opened();
    const assignment = await selected(fixture);
    assignment.setRole(assignment.draft()[0], 'owner', true);
    const saving = assignment.save();
    preview.next(impact({ previewID: 'initial-preview' }));
    await vi.waitFor(() =>
      expect((fixture.nativeElement as HTMLElement).textContent).toContain(
        'Confirm current access impact',
      ),
    );
    await fixture.whenStable();
    const older = new Subject<SpaceAccessPreview>();
    const newer = new Subject<SpaceAccessPreview>();
    api.preview.mockReturnValueOnce(older).mockReturnValueOnce(newer);
    const firstRefresh = controls(fixture.componentInstance).refreshPreview();
    const secondRefresh = controls(fixture.componentInstance).refreshPreview();
    await fixture.whenStable();
    newer.next(impact({ previewID: 'new-preview' }));
    await secondRefresh;
    await fixture.whenStable();
    older.next(impact({ previewID: 'old-preview' }));
    await firstRefresh;
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Confirm current access impact',
    );
    const confirming = controls(fixture.componentInstance).confirm();
    expect(api.commit).toHaveBeenCalledWith(
      'owner',
      ref,
      'new-preview',
      expect.any(String),
    );
    commit.next({
      granteeSpaceID: 'team',
      generation: 3,
      revision: 5,
      admissionCounts: counts,
      auditReceipt: 'audit-newest',
    });
    await confirming;
    await saving;
  });

  it('shows private-directory contacts as counts, never their qualified IDs or role-edit controls', async () => {
    const fixture = await opened(
      state({
        contacts: [
          {
            contactRef: {
              spaceID: 'secret_space',
              contactID: 'secret_contact',
            },
            roles: ['viewer'],
            effectiveRoles: ['viewer'],
            state: 'active',
          },
        ],
      }),
    );
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('1 contact names are unavailable');
    expect(text).not.toContain('secret_space');
    expect(text).not.toContain('secret_contact');
  });
});
