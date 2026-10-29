import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { IProjectRef } from '../core/project-context';
import { ProjectShareComponent } from './project-share.component';
import {
  ICreateProjectInviteResponse,
  IProjectAccess,
  ProjectSharingService,
} from './project-sharing.service';

const ref: IProjectRef = {
  storeId: 'firestore',
  spaceID: 'space_1',
  projectId: 'project_1',
};
const joinUrl =
  'https://datatug.app/join/group?id=invite_1&project=project_1#pin=1234';

describe('ProjectShareComponent', () => {
  let fixture: ComponentFixture<ProjectShareComponent>;
  let access: Subject<IProjectAccess>;
  const projectAccess = vi.fn();
  const createInvite = vi.fn();
  const authState = new BehaviorSubject({
    status: 'authenticated',
    user: { uid: 'u1', displayName: 'Alex', isAnonymous: false },
  });

  const root = () => fixture.nativeElement as HTMLElement;
  const q = (testId: string) =>
    root().querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const all = (testId: string) =>
    Array.from(
      root().querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`),
    );

  const create = async (projectRef: IProjectRef | undefined = ref) => {
    fixture = TestBed.createComponent(ProjectShareComponent);
    fixture.componentRef.setInput('projectRef', projectRef);
    fixture.componentRef.setInput('projectTitle', 'My first project');
    fixture.detectChanges();
    await fixture.whenStable();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    access = new Subject<IProjectAccess>();
    projectAccess.mockImplementation(() => access);
    TestBed.configureTestingModule({
      imports: [ProjectShareComponent],
      providers: [
        {
          provide: ProjectSharingService,
          useValue: { projectAccess, createInvite },
        },
        { provide: SneatAuthStateService, useValue: { authState } },
      ],
    });
  });

  const ownerAccess: IProjectAccess = {
    you: 'owner',
    members: [
      { contactID: 'c0', title: 'Alex', role: 'owner', basis: 'owner' },
      { contactID: 'c1', title: 'Bea', role: 'viewer', basis: 'joiner_pro' },
    ],
    pending: [
      {
        inviteID: 'i2',
        contactID: 'c2',
        title: '',
        role: 'viewer',
        createdAt: '2026-10-29T10:00:00Z',
        wouldJoin: 'needs_pro',
      },
    ],
  };

  it('repaints members and pending invites, with reasons, when project_access answers after the first render', async () => {
    await create();
    expect(projectAccess).toHaveBeenCalledWith(ref);
    expect(q('project-share-access')).toBeNull();

    access.next(ownerAccess);
    await fixture.whenStable();

    expect(
      all('project-share-member').map((item) => item.textContent?.trim()),
    ).toEqual([
      expect.stringContaining('Alex'),
      expect.stringContaining('Bea'),
    ]);
    expect(all('project-share-member')[1].textContent).toContain('viewer');
    expect(q('project-share-pending')?.textContent).toContain('Invited friend');
    expect(q('project-share-pending-reason')?.textContent?.trim()).toBe(
      "Needs Pro: yours or your friend's",
    );
    expect(q('project-share-create-link')).not.toBeNull();
  });

  it('creates a Viewer invite by default, reloads access, and keeps the operation id for a retry', async () => {
    await create();
    access.next({ you: 'owner', members: [], pending: [] });
    await fixture.whenStable();
    expect(root().textContent).toContain('Nobody else has access yet.');

    createInvite.mockReturnValueOnce(throwError(() => new Error('offline')));
    q('project-share-create-link')?.click();
    await fixture.whenStable();
    const firstOperation = createInvite.mock.calls[0][2];
    expect(createInvite.mock.calls[0].slice(0, 2)).toEqual([ref, 'viewer']);

    const created = new Subject<ICreateProjectInviteResponse>();
    createInvite.mockReturnValueOnce(created);
    q('project-share-create-link')?.click();
    expect(createInvite.mock.calls[1][2]).toBe(firstOperation);
    created.next({ inviteID: 'invite_1', pin: '1234', joinUrl });
    await fixture.whenStable();

    expect(q('project-share-link')?.textContent?.trim()).toBe(joinUrl);
    expect(projectAccess).toHaveBeenCalledTimes(2);
  });

  it('switches role to Contributor with a fresh operation id, and copies the link and the DataTug message', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    await create();
    access.next({ you: 'owner' });
    await fixture.whenStable();

    const component = fixture.componentInstance as unknown as {
      selectRole(value: unknown): void;
    };
    component.selectRole('nonsense');
    component.selectRole('viewer');
    component.selectRole('contributor');
    await fixture.whenStable();
    expect(root().textContent).toContain('Contributors can also save');

    createInvite.mockReturnValueOnce(
      of({ inviteID: 'invite_1', pin: '1234', joinUrl }),
    );
    q('project-share-create-link')?.click();
    await fixture.whenStable();
    expect(createInvite.mock.calls[0][1]).toBe('contributor');

    q('project-share-copy-link')?.click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenLastCalledWith(joinUrl);
    expect(root().textContent).toContain('Invite link copied.');

    q('project-share-copy-message')?.click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenLastCalledWith(
      `Alex invited you to the DataTug project "My first project"\n${joinUrl}`,
    );
    expect(root().textContent).not.toContain('Sneat');

    writeText.mockRejectedValueOnce(new Error('denied'));
    q('project-share-copy-link')?.click();
    await fixture.whenStable();
    expect(root().textContent).toContain('Copying is unavailable here');

    const newInvite = Array.from(root().querySelectorAll('ion-button')).find(
      (button) => button.textContent?.trim() === 'New invite',
    ) as HTMLElement;
    newInvite.click();
    await fixture.whenStable();
    expect(q('project-share-link')).toBeNull();
  });

  it('tells a non-owner that only the owner can invite, and shows no lists', async () => {
    await create();
    access.next({ you: 'viewer' });
    await fixture.whenStable();
    expect(q('project-share-not-owner')?.textContent).toContain('viewer');
    expect(q('project-share-create-link')).toBeNull();
    expect(q('project-share-access')).toBeNull();
  });

  it('shows the access read failure with a retry, and reads nothing for a non-Space ref', async () => {
    projectAccess.mockReturnValueOnce(throwError(() => new Error('denied')));
    await create();
    expect(root().querySelector('sneat-datatug-error-state')).not.toBeNull();
    (fixture.componentInstance as unknown as { reload(): void }).reload();
    expect(projectAccess).toHaveBeenCalledTimes(2);

    vi.clearAllMocks();
    await create({ storeId: 'github.com', projectId: 'o/r' });
    expect(projectAccess).not.toHaveBeenCalled();
    expect(q('project-share-unsupported')?.textContent).toContain(
      'Sharing is for DataTug Cloud projects.',
    );
    expect(root().querySelector('ion-skeleton-text')).toBeNull();
  });
});
