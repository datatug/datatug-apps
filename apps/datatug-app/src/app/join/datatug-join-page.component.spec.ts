import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import { InviteService } from '@sneat/extension-contactus';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { DatatugJoinPageComponent } from './datatug-join-page.component';
import {
  JOIN_PROJECT_API,
  isInviteGoneFailure,
  joinPageRefusal,
} from './join-project-api';
import {
  forgetJoinInvite,
  pinFromFragment,
  recallJoinInvite,
  rememberJoinInvite,
  sweepExpiredJoinInvites,
} from './join-invite-storage';

const joinInfo = {
  spaceID: 'space_1',
  space: { type: 'group', title: 'My first project' },
  invite: {
    id: 'invite_1',
    pin: '1234',
    status: 'active',
    created: '2026-10-29',
    from: { memberID: 'm1', title: 'Alex' },
    to: { channel: 'link' },
  },
  member: {},
};

describe('DatatugJoinPageComponent', () => {
  let fixture: ComponentFixture<DatatugJoinPageComponent>;
  let authState: BehaviorSubject<unknown>;
  let info: Subject<typeof joinInfo>;
  const getSpaceJoinInfo = vi.fn();
  const joinEligibility = vi.fn();
  const joinProject = vi.fn();
  const projectAccess = vi.fn();
  const navigate = vi.fn().mockResolvedValue(true);
  const navigateByUrl = vi.fn().mockResolvedValue(true);

  const signedIn = {
    status: 'authenticated',
    user: { uid: 'u2', isAnonymous: false },
  };
  const signedOut = { status: 'notAuthenticated' };
  /** A loaded user record for the signed-in caller, listing these Spaces. */
  const userRecord = (spaces: Record<string, object> = {}) => ({
    ...signedIn,
    userRecordStatus: 'ready',
    record: { spaces },
  });
  let userState: BehaviorSubject<unknown>;

  const root = () => fixture.nativeElement as HTMLElement;
  const q = (testId: string) =>
    root().querySelector<HTMLElement>(`[data-testid="${testId}"]`);

  const create = async (
    query: Record<string, string>,
    fragment: string | null,
  ) => {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: {
        snapshot: {
          paramMap: convertToParamMap({ spaceType: 'group' }),
          queryParamMap: convertToParamMap(query),
          fragment,
        },
      },
    });
    fixture = TestBed.createComponent(DatatugJoinPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    authState = new BehaviorSubject<unknown>(signedOut);
    info = new Subject();
    userState = new BehaviorSubject<unknown>(userRecord());
    getSpaceJoinInfo.mockImplementation(() => info);
    projectAccess.mockImplementation(() =>
      throwError(() => new HttpErrorResponse({ status: 403 })),
    );
    TestBed.configureTestingModule({
      imports: [DatatugJoinPageComponent],
      providers: [
        { provide: SneatAuthStateService, useValue: { authState } },
        { provide: SneatUserService, useValue: { userState } },
        {
          provide: JOIN_PROJECT_API,
          useValue: { joinEligibility, joinProject, projectAccess },
        },
        {
          provide: Router,
          useValue: {
            navigate,
            navigateByUrl,
            createUrlTree: (
              commands: string[],
              extras: { queryParams: Record<string, string> },
            ) => ({
              commands,
              extras,
            }),
            serializeUrl: (tree: {
              commands: string[];
              extras: { queryParams: Record<string, string> };
            }) =>
              `${tree.commands.join('/')}?${new URLSearchParams(tree.extras.queryParams)}`,
          },
        },
      ],
    });
    TestBed.overrideComponent(DatatugJoinPageComponent, {
      set: {
        providers: [{ provide: InviteService, useValue: { getSpaceJoinInfo } }],
      },
    });
  });

  const link = { id: 'invite_1', project: 'project_1' };

  it('shows the invite from join_info anonymously, and keeps the pin out of the sign-in return address', async () => {
    await create(link, 'pin=1234');
    expect(getSpaceJoinInfo).toHaveBeenCalledWith('invite_1', '1234');
    expect(q('join-sign-in')).not.toBeNull();

    info.next(joinInfo);
    await fixture.whenStable();
    expect(q('join-inviter')?.textContent).toContain('Alex invited you');
    expect(joinEligibility).not.toHaveBeenCalled();

    q('join-sign-in')?.click();
    expect(navigate).toHaveBeenCalledWith(['/login'], {
      queryParams: { returnTo: '/join/group?id=invite_1&project=project_1' },
    });
    expect(recallJoinInvite('invite_1')).toEqual({
      project: 'project_1',
      pin: '1234',
    });
  });

  it('after sign-in, restores the pin from storage without writing it back to the address, shows the title, and joins', async () => {
    rememberJoinInvite('invite_1', { project: 'project_1', pin: '1234' });
    authState.next(signedIn);
    const eligibility = new Subject();
    joinEligibility.mockReturnValueOnce(eligibility);
    joinProject.mockReturnValueOnce(
      of({ spaceID: 'space_1', projectID: 'project_1', role: 'viewer' }),
    );
    await create({ id: 'invite_1' }, null);
    expect(navigate).not.toHaveBeenCalled();

    info.next(joinInfo);
    await fixture.whenStable();
    expect(joinEligibility).toHaveBeenCalledWith({
      inviteID: 'invite_1',
      projectID: 'project_1',
      pin: '1234',
      spaceID: 'space_1',
    });
    eligibility.next({
      allowed: true,
      basis: 'joiner_pro',
      title: 'My first project',
    });
    await fixture.whenStable();
    expect(q('join-heading')?.textContent).toBe(
      'Join the DataTug project "My first project"',
    );

    q('join-button')?.click();
    await fixture.whenStable();
    expect(navigateByUrl).toHaveBeenCalledWith(
      '/space/space_1/store/firestore/project/project_1/overview',
    );
    expect(recallJoinInvite('invite_1')).toBeUndefined();
  });

  it('shows the upgrade prompt when join_eligibility says plan_required, with no Join button', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({
        allowed: false,
        reason: 'plan_required',
        upgradeUrl: 'https://datatug.app/pro',
      }),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(q('join-upgrade')?.textContent).toContain('needs a Pro plan');
    // join_eligibility changes no project or invite state: the invite is untouched.
    expect(q('join-upgrade')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      "Joining needs a Pro plan: yours, or your friend's with room for one more collaborator. Nothing has changed, and your invite stays valid after you upgrade.",
    );
    expect((q('join-upgrade-link') as unknown as { href: string }).href).toBe(
      'https://datatug.app/pro',
    );
    expect(q('join-button')).toBeNull();
    expect(joinProject).not.toHaveBeenCalled();
  });

  it('shows "no longer available" for project_unavailable', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({ allowed: false, reason: 'project_unavailable' }),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(q('join-unavailable')).not.toBeNull();
    expect(q('join-button')).toBeNull();
  });

  it('turns a 402 from join_project into the upgrade prompt, and other failures into a retryable error', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValue(
      of({ allowed: true, basis: 'owner_quota' }),
    );
    joinProject.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(q('join-heading')?.textContent).toBe('Join a DataTug project');

    q('join-button')?.click();
    await fixture.whenStable();
    expect(q('join-failed')).not.toBeNull();

    joinProject.mockReturnValueOnce(
      throwError(() =>
        Object.assign(new Error('refused'), {
          reason: 'plan_required',
          upgradeUrl: 'https://x.test/up',
        }),
      ),
    );
    q('join-button')?.click();
    await fixture.whenStable();
    expect(q('join-upgrade')).not.toBeNull();
    // A join_project refusal may come after the claim, which spends the invite (datatug/backend#130): no promise
    // that this link keeps working.
    const words = q('join-upgrade')?.textContent?.replace(/\s+/g, ' ');
    expect(words?.trim()).toBe(
      "Joining needs a Pro plan: yours, or your friend's with room for one more collaborator. You have not joined. Upgrade, then ask for a new invite link if this one no longer works.",
    );
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(recallJoinInvite('invite_1')).toEqual({
      project: 'project_1',
      pin: '1234',
    });
  });

  it('offers a retry when the eligibility check fails', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(throwError(() => new Error('offline')));
    joinEligibility.mockReturnValueOnce(
      of({ allowed: true, basis: 'joiner_pro' }),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(root().textContent).toContain('Your access could not be checked.');
    (
      fixture.componentInstance as unknown as { checkEligibility(): void }
    ).checkEligibility();
    await fixture.whenStable();
    expect(q('join-button')).not.toBeNull();
  });

  it('keeps the invite for the new tab the email sign-in link opens, which has its own sessionStorage', async () => {
    rememberJoinInvite('invite_1', { project: 'project_1', pin: '1234' });
    // A new tab of the same browser: sessionStorage starts empty, and the sign-in return address has no pin.
    sessionStorage.clear();
    await create(link, null);
    expect(q('join-invalid')).toBeNull();
    expect(getSpaceJoinInfo).toHaveBeenCalledWith('invite_1', '1234');
  });

  it('lets a newer fragment win over a stored pin', async () => {
    rememberJoinInvite('invite_1', { project: 'project_1', pin: '1111' });
    await create(link, 'pin=5678');
    expect(getSpaceJoinInfo).toHaveBeenCalledWith('invite_1', '5678');
    expect(recallJoinInvite('invite_1')?.pin).toBe('5678');
  });

  it('does not extend the age of the stored pin when the page loads again', async () => {
    vi.useFakeTimers({
      now: new Date('2026-10-30T10:00:00Z'),
      toFake: ['Date'],
    });
    rememberJoinInvite('invite_1', { project: 'project_1', pin: '1234' });
    vi.setSystemTime(new Date('2026-10-31T09:00:00Z'));
    await create(link, 'pin=1234');
    vi.setSystemTime(new Date('2026-10-31T10:00:00Z'));
    expect(recallJoinInvite('invite_1')).toBeUndefined();
    vi.useRealTimers();
  });

  it('forgets the pin when the join completes', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({ allowed: true, basis: 'owner_quota' }),
    );
    joinProject.mockReturnValueOnce(
      of({ spaceID: 'space_1', projectID: 'project_1', role: 'viewer' }),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    q('join-button')?.click();
    await fixture.whenStable();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('forgets the pin when join_info says the invite is gone', async () => {
    getSpaceJoinInfo.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 403 })),
    );
    await create(link, 'pin=1234');
    expect(q('join-invite-gone')).not.toBeNull();
    expect(recallJoinInvite('invite_1')).toBeUndefined();
  });

  it('keeps the pin after a failed join_info: the outage says nothing about the invite', async () => {
    getSpaceJoinInfo.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );
    await create(link, 'pin=1234');
    expect(q('join-info-failed')).not.toBeNull();
    expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
  });

  it('forgets the pin when join_eligibility says invite_invalid', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({ allowed: false, reason: 'invite_invalid' }),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(q('join-invite-invalid')).not.toBeNull();
    expect(recallJoinInvite('invite_1')).toBeUndefined();
  });

  it('forgets the pin when join_project says invite_invalid', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({ allowed: true, basis: 'owner_quota' }),
    );
    joinProject.mockReturnValueOnce(
      throwError(() =>
        Object.assign(new Error('refused'), { reason: 'invite_invalid' }),
      ),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    q('join-button')?.click();
    await fixture.whenStable();
    expect(q('join-invite-invalid')).not.toBeNull();
    expect(recallJoinInvite('invite_1')).toBeUndefined();
  });

  const attemptsCopy =
    'This invite link has failed too many times on your account. Try again tomorrow, or ask the person who invited you for a new link.';
  const words = (testId: string) =>
    q(testId)?.textContent?.replace(/\s+/g, ' ').trim();

  it('says so when join_eligibility reports too many PIN attempts, keeping the pin for tomorrow', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({ allowed: false, reason: 'invite_attempts_exceeded' }),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(words('join-attempts-exceeded')).toBe(attemptsCopy);
    expect(q('join-button')).toBeNull();
    expect(root().querySelectorAll('ion-button')).toHaveLength(0);
    expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
  });

  it('says so when join_project reports too many PIN attempts', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({ allowed: true, basis: 'owner_quota' }),
    );
    joinProject.mockReturnValueOnce(
      throwError(() =>
        Object.assign(new Error('refused'), {
          reason: 'invite_attempts_exceeded',
        }),
      ),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    q('join-button')?.click();
    await fixture.whenStable();
    expect(words('join-attempts-exceeded')).toBe(attemptsCopy);
    expect(q('join-failed')).toBeNull();
    expect(root().querySelectorAll('ion-button')).toHaveLength(0);
    expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
  });

  it('keeps the retry for a join_info 429 without that code', async () => {
    getSpaceJoinInfo.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 429 })),
    );
    await create(link, 'pin=1234');
    expect(q('join-info-failed')?.querySelector('ion-button')).not.toBeNull();
  });

  it('treats a 429 without that code as a generic, retryable failure', async () => {
    authState.next(signedIn);
    const limited = () => new HttpErrorResponse({ status: 429 });
    joinEligibility.mockReturnValueOnce(throwError(limited));
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(root().textContent).toContain('Your access could not be checked.');
    expect(q('join-attempts-exceeded')).toBeNull();

    joinEligibility.mockReturnValueOnce(
      of({ allowed: true, basis: 'owner_quota' }),
    );
    (
      fixture.componentInstance as unknown as { checkEligibility(): void }
    ).checkEligibility();
    await fixture.whenStable();
    joinProject.mockReturnValueOnce(throwError(limited));
    q('join-button')?.click();
    await fixture.whenStable();
    expect(q('join-failed')).not.toBeNull();
    expect(q('join-attempts-exceeded')).toBeNull();
    expect(q('join-invite-invalid')).toBeNull();
    expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
  });

  it('says the link is incomplete without an id, project or pin, and calls nothing', async () => {
    await create({ id: 'invite_1', project: 'project_1' }, null);
    expect(q('join-invalid')).not.toBeNull();
    expect(getSpaceJoinInfo).not.toHaveBeenCalled();
  });

  describe('asks project_access only when the caller may be a member', () => {
    const opened = async (allowed: boolean) => {
      joinEligibility.mockReturnValue(of({ allowed }));
      authState.next(signedIn);
      await create(link, 'pin=1234');
      info.next(joinInfo);
      await fixture.whenStable();
    };

    it('goes straight to the eligibility check when the loaded record does not list the Space', async () => {
      userState.next(userRecord({ another_space: {} }));
      await opened(true);
      expect(projectAccess).not.toHaveBeenCalled();
      expect(joinEligibility).toHaveBeenCalledTimes(1);
    });

    it('waits for the record, without asking anything, while it is still loading', async () => {
      userState.next({ ...signedIn, userRecordStatus: 'loading' });
      await opened(true);
      expect(projectAccess).not.toHaveBeenCalled();
      expect(joinEligibility).not.toHaveBeenCalled();
      userState.next(userRecord({ space_1: {} }));
      await fixture.whenStable();
      expect(projectAccess).toHaveBeenCalledTimes(1);
    });

    it('ignores a record that belongs to another account', async () => {
      userState.next({
        ...userRecord({ space_1: {} }),
        user: { uid: 'someone_else', isAnonymous: false },
      });
      await opened(true);
      expect(projectAccess).not.toHaveBeenCalled();
      expect(joinEligibility).not.toHaveBeenCalled();
    });

    it('opens the Overview for a stale record: the owner is refused the invite, and project_access confirms', async () => {
      projectAccess.mockReturnValueOnce(of({ you: 'owner' }));
      joinEligibility.mockReturnValue(
        of({ allowed: false, reason: 'invite_invalid' }),
      );
      authState.next(signedIn);
      await create(link, 'pin=1234');
      info.next(joinInfo);
      await fixture.whenStable();
      expect(projectAccess).toHaveBeenCalledTimes(1);
      expect(navigateByUrl).toHaveBeenCalledWith(
        '/space/space_1/store/firestore/project/project_1/overview',
      );
    });

    it('shows the invalid invite when project_access also denies it', async () => {
      joinEligibility.mockReturnValue(
        of({ allowed: false, reason: 'invite_invalid' }),
      );
      authState.next(signedIn);
      await create(link, 'pin=1234');
      info.next(joinInfo);
      await fixture.whenStable();
      expect(projectAccess).toHaveBeenCalledTimes(1);
      expect(navigateByUrl).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('no longer valid');
    });

    const refusedThenAsking = async () => {
      const access = new Subject<{ you: string }>();
      projectAccess.mockReturnValueOnce(access);
      joinEligibility.mockReturnValue(
        of({ allowed: false, reason: 'invite_invalid' }),
      );
      authState.next(signedIn);
      await create(link, 'pin=1234');
      info.next(joinInfo);
      await fixture.whenStable();
      // invite_invalid has come back, and the page has not decided yet: the pin must still be there.
      expect(projectAccess).toHaveBeenCalledTimes(1);
      expect(q('join-invite-invalid')).toBeNull();
      expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
      return access;
    };

    it('keeps the pin for a stale record until project_access confirms, then openProject forgets it', async () => {
      const access = await refusedThenAsking();
      access.next({ you: 'viewer' });
      await fixture.whenStable();
      expect(navigateByUrl).toHaveBeenCalledWith(
        '/space/space_1/store/firestore/project/project_1/overview',
      );
      expect(q('join-invite-invalid')).toBeNull();
      expect(recallJoinInvite('invite_1')).toBeUndefined();
    });

    it('forgets the pin when project_access denies and the refusal shows', async () => {
      const access = await refusedThenAsking();
      access.error(new HttpErrorResponse({ status: 403 }));
      await fixture.whenStable();
      expect(navigateByUrl).not.toHaveBeenCalled();
      expect(q('join-invite-invalid')).not.toBeNull();
      expect(recallJoinInvite('invite_1')).toBeUndefined();
    });

    it('keeps the pin and offers a retry when project_access has an outage, instead of calling it denied', async () => {
      const access = await refusedThenAsking();
      access.error(new HttpErrorResponse({ status: 503 }));
      await fixture.whenStable();
      expect(q('join-invite-invalid')).toBeNull();
      expect(q('join-eligibility-retry')).not.toBeNull();
      expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
    });

    it('asks project_access again on retry, so a retry cannot skip the membership confirmation', async () => {
      const access = await refusedThenAsking();
      access.error(new HttpErrorResponse({ status: 503 }));
      await fixture.whenStable();

      projectAccess.mockReturnValueOnce(of({ you: 'viewer' }));
      q('join-eligibility-retry')?.click();
      await fixture.whenStable();
      expect(projectAccess).toHaveBeenCalledTimes(2);
      // join_eligibility counts a PIN attempt: repeated retries must not burn the limit.
      expect(joinEligibility).toHaveBeenCalledTimes(1);
      expect(q('join-invite-invalid')).toBeNull();
      expect(navigateByUrl).toHaveBeenCalledWith(
        '/space/space_1/store/firestore/project/project_1/overview',
      );
    });

    it('keeps the confirmation on a retry after join_eligibility itself failed', async () => {
      joinEligibility.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 503 })),
      );
      joinEligibility.mockReturnValue(
        of({ allowed: false, reason: 'invite_invalid' }),
      );
      projectAccess.mockReturnValueOnce(of({ you: 'viewer' }));
      authState.next(signedIn);
      await create(link, 'pin=1234');
      info.next(joinInfo);
      await fixture.whenStable();
      expect(projectAccess).not.toHaveBeenCalled();

      q('join-eligibility-retry')?.click();
      await fixture.whenStable();
      expect(projectAccess).toHaveBeenCalledTimes(1);
      expect(q('join-invite-invalid')).toBeNull();
      expect(navigateByUrl).toHaveBeenCalled();
    });

    it('does not take an outage of the first project_access for a denial either', async () => {
      userState.next(userRecord({ space_1: {} }));
      projectAccess.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 503 })),
      );
      joinEligibility.mockReturnValue(
        of({ allowed: false, reason: 'invite_invalid' }),
      );
      authState.next(signedIn);
      await create(link, 'pin=1234');
      info.next(joinInfo);
      await fixture.whenStable();
      expect(q('join-invite-invalid')).toBeNull();
      expect(q('join-eligibility-retry')).not.toBeNull();
      expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
    });

    it('survives several outages in a row with one join_eligibility call, then shows a later denial', async () => {
      const access = await refusedThenAsking();
      access.error(new HttpErrorResponse({ status: 503 }));
      await fixture.whenStable();
      projectAccess.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 502 })),
      );
      q('join-eligibility-retry')?.click();
      await fixture.whenStable();
      expect(q('join-eligibility-retry')).not.toBeNull();
      expect(recallJoinInvite('invite_1')?.pin).toBe('1234');

      projectAccess.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 403 })),
      );
      q('join-eligibility-retry')?.click();
      await fixture.whenStable();
      expect(projectAccess).toHaveBeenCalledTimes(3);
      expect(joinEligibility).toHaveBeenCalledTimes(1);
      expect(q('join-invite-invalid')).not.toBeNull();
      expect(q('join-eligibility-retry')).toBeNull();
    });

    it('shows the refusal, with no retry, when project_access says the project is gone', async () => {
      const access = await refusedThenAsking();
      access.error(
        new HttpErrorResponse({
          status: 410,
          error: { error: { code: 'project_unavailable' } },
        }),
      );
      await fixture.whenStable();
      expect(q('join-invite-invalid')).not.toBeNull();
      expect(q('join-eligibility-retry')).toBeNull();
      expect(recallJoinInvite('invite_1')).toBeUndefined();
    });

    it('treats a network failure of project_access like an outage', async () => {
      const access = await refusedThenAsking();
      access.error(new Error('offline'));
      await fixture.whenStable();
      expect(q('join-invite-invalid')).toBeNull();
      expect(recallJoinInvite('invite_1')?.pin).toBe('1234');
    });

    it('does not ask project_access for a plan refusal', async () => {
      joinEligibility.mockReturnValue(
        of({ allowed: false, reason: 'plan_required' }),
      );
      authState.next(signedIn);
      await create(link, 'pin=1234');
      info.next(joinInfo);
      await fixture.whenStable();
      expect(projectAccess).not.toHaveBeenCalled();
    });

    it('does nothing after the page is gone, whichever read was pending', async () => {
      const access = new Subject<{ you: string }>();
      projectAccess.mockReturnValueOnce(access);
      userState.next({ ...signedIn, userRecordStatus: 'loading' });
      await opened(true);
      userState.next(userRecord({ space_1: {} }));
      await fixture.whenStable();
      expect(projectAccess).toHaveBeenCalledTimes(1);
      fixture.destroy();
      access.next({ you: 'viewer' });
      expect(navigateByUrl).not.toHaveBeenCalled();
    });

    it('asks nothing when the page is gone before the record loads', async () => {
      userState.next({ ...signedIn, userRecordStatus: 'loading' });
      await opened(true);
      fixture.destroy();
      userState.next(userRecord({ space_1: {} }));
      expect(projectAccess).not.toHaveBeenCalled();
      expect(joinEligibility).not.toHaveBeenCalled();
    });

    it('still asks when the record failed to load, and falls through on the denial', async () => {
      userState.next({ ...signedIn, userRecordStatus: 'failed' });
      await opened(true);
      expect(projectAccess).toHaveBeenCalledTimes(1);
      expect(joinEligibility).toHaveBeenCalledTimes(1);
    });

    it('still asks when the record never settles', async () => {
      vi.useFakeTimers();
      try {
        userState.next({ ...signedIn, userRecordStatus: 'loading' });
        joinEligibility.mockReturnValue(of({ allowed: true }));
        authState.next(signedIn);
        const created = create(link, 'pin=1234');
        await vi.advanceTimersByTimeAsync(0);
        await created;
        info.next(joinInfo);
        await vi.advanceTimersByTimeAsync(0);
        expect(projectAccess).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(5000);
        expect(projectAccess).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('opens the Overview straight away for a caller who is already a member', async () => {
    authState.next(signedIn);
    userState.next(userRecord({ space_1: {} }));
    projectAccess.mockReturnValueOnce(of({ you: 'viewer' }));
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(projectAccess).toHaveBeenCalledWith({
      storeId: 'firestore',
      spaceID: 'space_1',
      projectId: 'project_1',
    });
    expect(joinEligibility).not.toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledWith(
      '/space/space_1/store/firestore/project/project_1/overview',
    );
  });

  it('says the invite is no longer valid for a wrong pin, with no retry loop', async () => {
    authState.next(signedIn);
    joinEligibility.mockReturnValueOnce(
      of({ allowed: false, reason: 'invite_invalid' }),
    );
    await create(link, 'pin=1234');
    info.next(joinInfo);
    await fixture.whenStable();
    expect(q('join-invite-invalid')?.textContent).toContain(
      'This invite is no longer valid',
    );
    expect(q('join-button')).toBeNull();
  });

  it('says the invite is no longer valid when join_info refuses it, without "Try again"', async () => {
    getSpaceJoinInfo.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'invite_invalid' } },
          }),
      ),
    );
    await create(link, 'pin=9999');
    expect(q('join-invite-gone')).not.toBeNull();
    expect(q('join-invite-gone')?.textContent).toContain(
      'Ask the person who invited you for a new invite link.',
    );
    expect(root().textContent).not.toContain('Try again');
  });

  it('says the invite could not be opened when join_info fails, and retries', async () => {
    getSpaceJoinInfo.mockReturnValueOnce(
      throwError(() => new Error('expired')),
    );
    await create(link, 'pin=1234');
    expect(q('join-info-failed')).not.toBeNull();
    (fixture.componentInstance as unknown as { retry(): void }).retry();
    info.next(joinInfo);
    await fixture.whenStable();
    expect(q('join-card')).not.toBeNull();
  });
});

describe('join invite storage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it('expires a record after a day, and sweeps the expired records of other invites', () => {
    vi.useFakeTimers({ now: new Date('2026-10-30T10:00:00Z') });
    rememberJoinInvite('i1', { project: 'p1', pin: '1' });
    vi.setSystemTime(new Date('2026-10-31T09:59:00Z'));
    expect(recallJoinInvite('i1')).toEqual({ project: 'p1', pin: '1' });
    vi.setSystemTime(new Date('2026-10-31T10:00:00Z'));
    rememberJoinInvite('i2', { project: 'p2', pin: '2' });
    expect(localStorage.getItem('datatug.join.i1')).toBeNull();
    expect(recallJoinInvite('i2')).toEqual({ project: 'p2', pin: '2' });
  });

  it('keeps the first save time for an unchanged pin, and starts again for a new one', () => {
    vi.useFakeTimers({ now: new Date('2026-10-30T10:00:00Z') });
    rememberJoinInvite('i1', { project: 'p1', pin: '1' });
    vi.setSystemTime(new Date('2026-10-31T09:00:00Z'));
    rememberJoinInvite('i1', { project: 'p1', pin: '1' });
    vi.setSystemTime(new Date('2026-10-31T10:00:00Z'));
    expect(recallJoinInvite('i1')).toBeUndefined();

    rememberJoinInvite('i1', { project: 'p1', pin: '1' });
    vi.setSystemTime(new Date('2026-10-31T11:00:00Z'));
    rememberJoinInvite('i1', { project: 'p1', pin: '2' });
    vi.setSystemTime(new Date('2026-11-01T10:30:00Z'));
    expect(recallJoinInvite('i1')?.pin).toBe('2');
  });

  it('sweeps expired records at app start without touching live ones or other keys', () => {
    vi.useFakeTimers({ now: new Date('2026-10-30T10:00:00Z') });
    rememberJoinInvite('old', { project: 'p1', pin: '1' });
    vi.setSystemTime(new Date('2026-10-31T09:00:00Z'));
    rememberJoinInvite('live', { project: 'p2', pin: '2' });
    localStorage.setItem('emailForSignIn', 'a@example.test');
    vi.setSystemTime(new Date('2026-10-31T10:00:00Z'));
    sweepExpiredJoinInvites();
    expect(localStorage.getItem('datatug.join.old')).toBeNull();
    expect(localStorage.getItem('datatug.join.live')).not.toBeNull();
    expect(localStorage.getItem('emailForSignIn')).toBe('a@example.test');
  });

  it('leaves other localStorage keys alone', () => {
    localStorage.setItem('emailForSignIn', 'a@example.test');
    rememberJoinInvite('i1', { project: 'p1', pin: '1' });
    expect(localStorage.getItem('emailForSignIn')).toBe('a@example.test');
  });

  it('reads the pin from the fragment only when it is well formed', () => {
    expect(pinFromFragment('pin=1234')).toBe('1234');
    expect(pinFromFragment('#pin=ab_9')).toBe('ab_9');
    expect(pinFromFragment('pin=<x>')).toBeUndefined();
    expect(pinFromFragment(null)).toBeUndefined();
    expect(pinFromFragment('other=1')).toBeUndefined();
  });

  it('keeps, recalls and forgets an invite by id, ignoring malformed records', () => {
    rememberJoinInvite('i1', { project: 'p1', pin: '1' });
    expect(recallJoinInvite('i1')).toEqual({ project: 'p1', pin: '1' });
    forgetJoinInvite('i1');
    expect(recallJoinInvite('i1')).toBeUndefined();
    localStorage.setItem(
      'datatug.join.i2',
      JSON.stringify({ project: 'p/../x', pin: '1', savedAt: Date.now() }),
    );
    expect(recallJoinInvite('i2')).toBeUndefined();
    localStorage.setItem('datatug.join.i3', 'not json');
    expect(recallJoinInvite('i3')).toBeUndefined();
  });

  it('never throws when storage is blocked', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', {
      get length() {
        return blocked();
      },
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
    });
    try {
      expect(() =>
        rememberJoinInvite('i1', { project: 'p', pin: '1' }),
      ).not.toThrow();
      expect(recallJoinInvite('i1')).toBeUndefined();
      expect(() => forgetJoinInvite('i1')).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('join failure helpers', () => {
  it('tells a refused invite from a retryable failure', () => {
    expect(isInviteGoneFailure(new HttpErrorResponse({ status: 404 }))).toBe(
      true,
    );
    expect(
      isInviteGoneFailure(
        new HttpErrorResponse({
          status: 400,
          error: { error: { code: 'invite_invalid' } },
        }),
      ),
    ).toBe(true);
    expect(
      isInviteGoneFailure(
        new HttpErrorResponse({
          status: 500,
          error: { error: { code: 'invite_invalid' } },
        }),
      ),
    ).toBe(true);
    expect(
      isInviteGoneFailure(
        new HttpErrorResponse({
          status: 500,
          error: { reason: 'invite_invalid' },
        }),
      ),
    ).toBe(true);
    for (const status of [408, 429, 503])
      expect(isInviteGoneFailure(new HttpErrorResponse({ status }))).toBe(
        false,
      );
    expect(isInviteGoneFailure(new Error('offline'))).toBe(false);
    expect(isInviteGoneFailure(undefined)).toBe(false);
  });
});

describe('joinPageRefusal', () => {
  it('reads the refusal of a join error, and nothing else', () => {
    expect(joinPageRefusal(undefined)).toBeUndefined();
    expect(joinPageRefusal('x')).toBeUndefined();
    expect(joinPageRefusal({ reason: 'other' })).toBeUndefined();
    expect(joinPageRefusal({ reason: 'project_unavailable' })).toEqual({
      reason: 'project_unavailable',
    });
    expect(
      joinPageRefusal({ reason: 'plan_required', upgradeUrl: 'https://u' }),
    ).toEqual({ reason: 'plan_required', upgradeUrl: 'https://u' });
  });
});
