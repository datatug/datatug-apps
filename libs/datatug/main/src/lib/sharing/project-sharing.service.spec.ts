import { HttpErrorResponse, HttpParams } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';
import { IProjectRef } from '../core/project-context';
import { DatatugApiService } from '../services/base/datatug-api.service';
import {
  JoinRefusedError,
  ProjectSharingService,
  inviteMessage,
  joinRefusalOf,
  pendingInviteReason,
  roleLabel,
} from './project-sharing.service';

const ref: IProjectRef = {
  storeId: 'firestore',
  spaceID: 'space_1',
  projectId: 'project_1',
};
const invite = {
  spaceID: 'space_1',
  projectID: 'project_1',
  inviteID: 'invite_1',
  pin: '1234',
};

describe('ProjectSharingService', () => {
  const get = vi.fn();
  const post = vi.fn();
  let service: ProjectSharingService;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: { get, post } }],
    });
    service = TestBed.inject(ProjectSharingService);
  });

  const paramsOf = (call: unknown[]) =>
    Object.fromEntries(
      (call[1] as HttpParams)
        .keys()
        .map((key) => [key, (call[1] as HttpParams).get(key)]),
    );

  it('reads project_access for the Space project', async () => {
    get.mockReturnValueOnce(of({ you: 'owner', members: [], pending: [] }));
    await expect(firstValueFrom(service.projectAccess(ref))).resolves.toEqual({
      you: 'owner',
      members: [],
      pending: [],
    });
    expect(get.mock.calls[0][0]).toBe('datatug/projects/project_access');
    expect(paramsOf(get.mock.calls[0])).toEqual({
      storage: 'firestore',
      spaceID: 'space_1',
      project: 'project_1',
    });
  });

  it('refuses a ref that is not a Space project, before any request', () => {
    expect(() =>
      service.projectAccess({ storeId: 'firestore', projectId: 'p1' }),
    ).toThrow(/Space projects only/);
    expect(get).not.toHaveBeenCalled();
  });

  it('creates a link invite with the role and the caller-minted operation id', async () => {
    post.mockReturnValueOnce(
      of({
        inviteID: 'i',
        pin: '1',
        joinUrl: 'https://app/join/group?id=i&project=p#pin=1',
      }),
    );
    await firstValueFrom(service.createInvite(ref, 'viewer', 'op_1'));
    expect(post).toHaveBeenCalledWith('datatug/projects/create_invite', {
      storage: 'firestore',
      spaceID: 'space_1',
      project: 'project_1',
      operationId: 'op_1',
      role: 'viewer',
      channel: 'link',
    });
  });

  it('checks join eligibility by POST with the pin in the body only, and passes the title through', async () => {
    post.mockReturnValueOnce(
      of({ allowed: true, basis: 'joiner_pro', title: 'My first project' }),
    );
    await expect(
      firstValueFrom(service.joinEligibility(invite)),
    ).resolves.toEqual({
      allowed: true,
      basis: 'joiner_pro',
      title: 'My first project',
    });
    // The pin goes in a POST body, never in a URL: no GET at all, and no request URL carries it.
    expect(get).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith('datatug/projects/join_eligibility', {
      storage: 'firestore',
      spaceID: 'space_1',
      project: 'project_1',
      inviteID: 'invite_1',
      pin: '1234',
    });
    for (const call of [...get.mock.calls, ...post.mock.calls])
      expect(String(call[0])).not.toContain('1234');
  });

  it('turns a 402, 410 or 403 invite_invalid eligibility response into a refusal, and rethrows anything else', async () => {
    post.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 402,
            // The backend's shape: nested code, plus reason and upgradeUrl at the top level.
            error: {
              error: { code: 'plan_required' },
              reason: 'plan_required',
              upgradeUrl: 'https://datatug.app/pro',
            },
          }),
      ),
    );
    await expect(
      firstValueFrom(service.joinEligibility(invite)),
    ).resolves.toEqual({
      allowed: false,
      reason: 'plan_required',
      upgradeUrl: 'https://datatug.app/pro',
    });
    post.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 410, error: 'gone' })),
    );
    await expect(
      firstValueFrom(service.joinEligibility(invite)),
    ).resolves.toEqual({
      allowed: false,
      reason: 'project_unavailable',
    });
    post.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'invite_invalid' } },
          }),
      ),
    );
    await expect(
      firstValueFrom(service.joinEligibility(invite)),
    ).resolves.toEqual({ allowed: false, reason: 'invite_invalid' });
    const outage = new HttpErrorResponse({ status: 503 });
    post.mockReturnValueOnce(throwError(() => outage));
    await expect(firstValueFrom(service.joinEligibility(invite))).rejects.toBe(
      outage,
    );
  });

  it('joins and returns the project ref', async () => {
    post.mockReturnValueOnce(
      of({ spaceID: 'space_1', projectID: 'project_1', role: 'viewer' }),
    );
    await expect(firstValueFrom(service.joinProject(invite))).resolves.toEqual({
      spaceID: 'space_1',
      projectID: 'project_1',
      role: 'viewer',
    });
    expect(post).toHaveBeenCalledWith('datatug/projects/join_project', {
      storage: 'firestore',
      spaceID: 'space_1',
      project: 'project_1',
      inviteID: 'invite_1',
      pin: '1234',
    });
  });

  it('refuses on a 429 with invite_attempts_exceeded, on both routes', async () => {
    const limited = () =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 429,
            error: { error: { code: 'invite_attempts_exceeded' } },
          }),
      );
    post.mockReturnValueOnce(limited());
    await expect(
      firstValueFrom(service.joinEligibility(invite)),
    ).resolves.toEqual({ allowed: false, reason: 'invite_attempts_exceeded' });
    post.mockReturnValueOnce(limited());
    const refused = await firstValueFrom(service.joinProject(invite)).catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(JoinRefusedError);
    expect((refused as JoinRefusedError).reason).toBe(
      'invite_attempts_exceeded',
    );
    expect((refused as JoinRefusedError).message).toBe(
      'This invite link has failed too many times on your account.',
    );
  });

  it('leaves a 429 without that code as the failure it was, on both routes', async () => {
    const busy = new HttpErrorResponse({ status: 429 });
    post.mockReturnValueOnce(throwError(() => busy));
    await expect(firstValueFrom(service.joinEligibility(invite))).rejects.toBe(
      busy,
    );
    post.mockReturnValueOnce(throwError(() => busy));
    await expect(firstValueFrom(service.joinProject(invite))).rejects.toBe(
      busy,
    );
    expect(joinRefusalOf(busy)).toBeUndefined();
  });

  it('fails a join with JoinRefusedError on 402, and on a response without the project', async () => {
    post.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 402,
            error: JSON.stringify({
              reason: 'plan_required',
              upgradeUrl: 'https://x.test/up',
            }),
          }),
      ),
    );
    const refused = await firstValueFrom(service.joinProject(invite)).catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(JoinRefusedError);
    expect((refused as JoinRefusedError).upgradeUrl).toBe('https://x.test/up');

    post.mockReturnValueOnce(of({}));
    await expect(firstValueFrom(service.joinProject(invite))).rejects.toThrow(
      /did not name the project/,
    );
  });
});

describe('sharing copy', () => {
  it('maps every wouldJoin value to its one reason', () => {
    expect(pendingInviteReason('needs_pro')).toBe(
      "Needs Pro: yours or your friend's",
    );
    expect(pendingInviteReason('owner_quota_full')).toBe(
      'Your Pro quota is full',
    );
    expect(pendingInviteReason('allowed')).toBe('Not accepted yet');
    expect(pendingInviteReason('other')).toBe('Waiting');
  });

  it('labels roles', () => {
    expect(['owner', 'contributor', 'viewer', 'x'].map(roleLabel)).toEqual([
      'Owner',
      'Contributor',
      'Viewer',
      'x',
    ]);
  });

  it('writes DataTug invite copy followed by the link', () => {
    expect(inviteMessage('Alex', 'My first project', 'https://l')).toBe(
      'Alex invited you to the DataTug project "My first project"\nhttps://l',
    );
    expect(inviteMessage(' ', 'P', 'https://l')).toMatch(/^Someone invited/);
  });

  it('recognises refusals by status or code, ignores other errors and unsafe upgrade URLs', () => {
    expect(joinRefusalOf(new Error('x'))).toBeUndefined();
    expect(
      joinRefusalOf(new HttpErrorResponse({ status: 500 })),
    ).toBeUndefined();
    const byCode = joinRefusalOf(
      new HttpErrorResponse({
        status: 400,
        error: { code: 'project_unavailable' },
      }),
    );
    expect(byCode?.reason).toBe('project_unavailable');
    expect(byCode?.message).toMatch(/no longer available/);
    const unsafe = joinRefusalOf(
      new HttpErrorResponse({
        status: 402,
        error: { upgradeUrl: 'javascript:alert(1)' },
      }),
    );
    expect(unsafe?.reason).toBe('plan_required');
    expect(unsafe?.upgradeUrl).toBeUndefined();
    expect(unsafe?.message).toMatch(/Pro plan/);
    const same = new JoinRefusedError('plan_required');
    expect(joinRefusalOf(same)).toBe(same);
    expect(
      joinRefusalOf(new HttpErrorResponse({ status: 402, error: 'not json' }))
        ?.reason,
    ).toBe('plan_required');
  });

  it('words an invalid invite', () => {
    expect(new JoinRefusedError('invite_invalid').message).toBe(
      'This invite is no longer valid.',
    );
  });

  it('reads the nested backend error code on a join', async () => {
    const get = vi.fn();
    const post = vi.fn().mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'invite_invalid' } },
          }),
      ),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: { get, post } }],
    });
    const refused = await firstValueFrom(
      TestBed.inject(ProjectSharingService).joinProject(invite),
    ).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(JoinRefusedError);
    expect((refused as JoinRefusedError).reason).toBe('invite_invalid');
  });
});
