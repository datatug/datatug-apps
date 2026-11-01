import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { SneatApiNotAuthenticatedError } from '@sneat/api';
import { SneatAuthStateService } from '@sneat/auth-core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, firstValueFrom, of, Subject, throwError } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import {
  FIRST_CONTRACT_VERSION,
  isPreContractVersion,
  ProjectEnvironmentStateService,
} from './project-environment-state.service';
import { ProjectQueryApiService } from './project-query-api.service';

const ref = {
  storeId: 'http-localhost:18989',
  projectId: 'demo',
  projectApi: 'local' as const,
};
const response = {
  contract: 'environment-state/1',
  scope: {
    storeId: 'local',
    projectId: 'demo',
    projectApi: 'local',
    authorityId: 'agent',
  },
  scopeBinding: 'a'.repeat(64),
  revision: 'r1',
  environments: [{ id: 'dev' }, { id: 'prod', title: 'prod' }],
  savedOrder: ['prod', 'dev'],
  order: ['prod', 'dev'],
  needsRepair: false,
  capabilities: {
    canReadOrder: true,
    canWriteOrder: false,
    canCreateEnvironment: false,
  },
};
describe('ProjectEnvironmentStateService scope', () => {
  const api = {
    environmentState: vi.fn(),
    environmentReference: vi.fn(() => ({
      storeId: 'local',
      projectId: 'demo',
      projectApi: 'local',
    })),
    agentInfo: vi.fn(() => of({ version: '0.78.0' })),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    // A test that pins another agent version must not leak it into the next one.
    api.agentInfo.mockReturnValue(of({ version: '0.78.0' }));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ProjectItemVisibilityService,
          useValue: { archived: () => of(new Set<string>()) },
        },
        { provide: ProjectQueryApiService, useValue: api },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: of({ status: 'authenticated', user: { uid: 'u1' } }),
          },
        },
      ],
    });
  });
  it('never asks for environment state of a personal cloud project, which the API refuses without a Space', async () => {
    const legacy = vi.fn(() => of([]));
    const view = await firstValueFrom(
      TestBed.inject(ProjectEnvironmentStateService).view(
        { storeId: 'firestore', projectId: 'N4qxYiAK' },
        legacy,
      ),
    );
    expect(api.environmentState).not.toHaveBeenCalled();
    expect(view.items).toEqual([]);
    expect(view.state).toBeUndefined();
    expect(view.reason).toMatch(/Space/);
  });

  it('validates wire scope while keeping canonical custom order', async () => {
    api.environmentState.mockReturnValue(of(response));
    const result = await firstValueFrom(
      TestBed.inject(ProjectEnvironmentStateService).read(ref),
    );
    expect(result.environments.map((row) => row.id)).toEqual(['prod', 'dev']);
    expect(api.environmentState).toHaveBeenCalledWith(ref);
  });
  it('rejects another authority project qualifier instead of publishing its list', async () => {
    api.environmentState.mockReturnValue(
      of({ ...response, scope: { ...response.scope, projectApi: 'cloud' } }),
    );
    await expect(
      firstValueFrom(TestBed.inject(ProjectEnvironmentStateService).read(ref)),
    ).rejects.toThrow('scope');
  });
  it('does not disguise a missing current endpoint as an old agent', async () => {
    api.environmentState.mockReturnValue(throwError(() => ({ status: 404 })));
    const legacy = vi.fn(() => of([{ id: 'local', title: 'local' }]));
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(ref, legacy),
      ),
    ).rejects.toEqual({ status: 404 });
    expect(legacy).not.toHaveBeenCalled();
  });
  it('does not disguise a structured 404 from a current agent as an old agent', async () => {
    const failure = { status: 404, error: { error: { code: 'NOT_FOUND' } } };
    api.environmentState.mockReturnValue(throwError(() => failure));
    const legacy = vi.fn(() => of([{ id: 'local', title: 'local' }]));
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(ref, legacy),
      ),
    ).rejects.toBe(failure);
    expect(legacy).not.toHaveBeenCalled();
  });
  it('keeps a released agent without the route readonly', async () => {
    api.environmentState.mockReturnValue(
      throwError(() => ({ status: 404, error: '404 page not found\n' })),
    );
    const result = await firstValueFrom(
      TestBed.inject(ProjectEnvironmentStateService).view(ref, () =>
        of([{ id: 'local', title: 'local' }]),
      ),
    );
    expect(result.state).toBeUndefined();
    expect(result.items).toEqual([{ id: 'local', title: 'local' }]);
    expect(result.reason).toContain('Update');
  });
  it('keeps a reachable released agent readonly when its CORS-less 404 reaches the browser as status 0', async () => {
    api.environmentState.mockReturnValue(throwError(() => ({ status: 0 })));
    const result = await firstValueFrom(
      TestBed.inject(ProjectEnvironmentStateService).view(ref, () =>
        of([{ id: 'local', title: 'local' }]),
      ),
    );
    expect(api.agentInfo).toHaveBeenCalledWith(ref);
    expect(result.items).toEqual([{ id: 'local', title: 'local' }]);
    expect(result.reason).toContain('Update');
  });
  it('surfaces the real network error when the agent does not answer agent-info either', async () => {
    const failure = {
      status: 0,
      message: 'Http failure response: 0 Unknown Error',
    };
    api.environmentState.mockReturnValue(throwError(() => failure));
    api.agentInfo.mockReturnValueOnce(throwError(() => ({ status: 0 })));
    const legacy = vi.fn(() => of([{ id: 'local', title: 'local' }]));
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(ref, legacy),
      ),
    ).rejects.toBe(failure);
    expect(legacy).not.toHaveBeenCalled();
  });
  it.each([
    ['status 0', { status: 0, message: 'Unknown Error' }],
    ['a plain-text 404', { status: 404, error: '404 page not found\n' }],
  ])(
    'surfaces %s from a contract agent (0.113.0) instead of calling it old',
    async (_name, failure) => {
      api.environmentState.mockReturnValue(throwError(() => failure));
      api.agentInfo.mockReturnValue(of({ version: '0.113.0' }));
      const legacy = vi.fn(() => of([{ id: 'local', title: 'local' }]));
      await expect(
        firstValueFrom(
          TestBed.inject(ProjectEnvironmentStateService).view(ref, legacy),
        ),
      ).rejects.toBe(failure);
      expect(legacy).not.toHaveBeenCalled();
    },
  );
  it.each([
    [
      '0.110.1',
      'a plain-text 404',
      { status: 404, error: '404 page not found\n' },
    ],
    [
      'v0.111.0',
      'a plain-text 404',
      { status: 404, error: '404 page not found\n' },
    ],
    [
      '0.112.0',
      'a plain-text 404',
      { status: 404, error: '404 page not found\n' },
    ],
    ['0.110.1', 'status 0', { status: 0, message: 'Unknown Error' }],
    ['v0.111.0', 'status 0', { status: 0, message: 'Unknown Error' }],
    ['0.112.0', 'status 0', { status: 0, message: 'Unknown Error' }],
  ])(
    'reads released agent %s answering %s (no environment-state route) as the legacy list',
    async (version, _signal, failure) => {
      api.environmentState.mockReturnValue(throwError(() => failure));
      api.agentInfo.mockReturnValue(of({ version }));
      const result = await firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(ref, () =>
          of([{ id: 'local', title: 'local' }]),
        ),
      );
      expect(result.state).toBeUndefined();
      expect(result.items).toEqual([{ id: 'local', title: 'local' }]);
      expect(result.reason).toContain('Update');
    },
  );
  it.each(['0.113.0', 'v0.113.1'])(
    'surfaces a plain-text 404 from contract agent %s instead of a legacy read',
    async (version) => {
      const failure = { status: 404, error: '404 page not found\n' };
      api.environmentState.mockReturnValue(throwError(() => failure));
      api.agentInfo.mockReturnValue(of({ version }));
      const legacy = vi.fn(() => of([{ id: 'local', title: 'local' }]));
      await expect(
        firstValueFrom(
          TestBed.inject(ProjectEnvironmentStateService).view(ref, legacy),
        ),
      ).rejects.toBe(failure);
      expect(legacy).not.toHaveBeenCalled();
    },
  );
  it('gates on the first contract release, v0.113.0', () => {
    expect(FIRST_CONTRACT_VERSION).toEqual([0, 113, 0]);
  });
  it.each([
    ['0.78.0', true],
    ['0.110.0', true],
    ['v0.110.1', true],
    ['0.110.2', true],
    ['v0.111.0', true],
    ['0.112.0', true],
    ['0.112.9', true],
    ['0.113.0', false],
    ['v0.113.0', false],
    ['0.113.1', false],
    ['0.114.0', false],
    ['1.0.0', false],
    [undefined, false],
    ['', false],
    ['dev', false],
  ])('isPreContractVersion(%s) is %s', (version, expected) => {
    expect(isPreContractVersion({ version })).toBe(expected);
  });
  it.each([null, {}, { version: 113 }])(
    'treats agent-info %j without a readable version as current',
    (info) => {
      expect(isPreContractVersion(info)).toBe(false);
    },
  );
  it('surfaces a failed legacy read of a reachable agent', async () => {
    api.environmentState.mockReturnValue(throwError(() => ({ status: 0 })));
    const down = { status: 0, message: 'down' };
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(ref, () =>
          throwError(() => down),
        ),
      ),
    ).rejects.toBe(down);
  });
  it('keeps explicit unsupported agents readonly', async () => {
    api.environmentState.mockReturnValue(throwError(() => ({ status: 426 })));
    const result = await firstValueFrom(
      TestBed.inject(ProjectEnvironmentStateService).view(ref, () =>
        of([{ id: 'local', title: 'local' }]),
      ),
    );
    expect(result.state).toBeUndefined();
    expect(result.items).toEqual([{ id: 'local', title: 'local' }]);
    expect(result.reason).toContain('Update');
  });
  const github = { storeId: 'github.com', projectId: 'datatug/demo' };
  const signIn = 'Sign in to create environments or manage shared order.';
  const noAccess =
    'These environments are read from the public repository. Managing them needs access to this project in DataTug.';
  it.each([
    [
      'github.com',
      'a signed-out visitor',
      SneatApiNotAuthenticatedError,
      signIn,
    ],
    ['github', 'a signed-out visitor', SneatApiNotAuthenticatedError, signIn],
    ['github.com', 'a refused visitor', { status: 401 }, signIn],
    ['github.com', 'a forbidden visitor', { status: 403 }, noAccess],
    [
      'github.com',
      'a project the hosted API does not know',
      { status: 404 },
      noAccess,
    ],
  ])(
    'reads a public %s project directly for %s, without management state',
    async (storeId, _, error, reason) => {
      api.environmentState.mockReturnValue(throwError(() => error));
      const legacy = vi.fn(() => of([{ id: 'dev', title: 'dev' }]));
      const result = await firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(
          { ...github, storeId },
          legacy,
        ),
      );
      expect(result).toEqual({ items: [{ id: 'dev', title: 'dev' }], reason });
      expect(result.state).toBeUndefined();
      expect(legacy).toHaveBeenCalledTimes(1);
    },
  );
  it.each([{ status: 403 }, { status: 404 }, SneatApiNotAuthenticatedError])(
    'surfaces a private or missing repository instead of an empty list (%s)',
    async (error) => {
      api.environmentState.mockReturnValue(throwError(() => error));
      const notFound = { status: 404, message: 'Not Found' };
      await expect(
        firstValueFrom(
          TestBed.inject(ProjectEnvironmentStateService).view(github, () =>
            throwError(() => notFound),
          ),
        ),
      ).rejects.toBe(notFound);
    },
  );
  it('does not read a shared Space GitHub project from the repository', async () => {
    api.environmentState.mockReturnValue(
      throwError(() => SneatApiNotAuthenticatedError),
    );
    const legacy = vi.fn(() => of([]));
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(
          { ...github, spaceID: 's1' },
          legacy,
        ),
      ),
    ).rejects.toBe(SneatApiNotAuthenticatedError);
    expect(legacy).not.toHaveBeenCalled();
  });
  it('still surfaces an outage of the hosted API for a GitHub project', async () => {
    api.environmentState.mockReturnValue(throwError(() => ({ status: 500 })));
    const legacy = vi.fn(() => of([]));
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(github, legacy),
      ),
    ).rejects.toEqual({ status: 500 });
    expect(legacy).not.toHaveBeenCalled();
  });
  it('does not read a cloud-API GitHub project from the repository', async () => {
    api.environmentState.mockReturnValue(
      throwError(() => SneatApiNotAuthenticatedError),
    );
    const legacy = vi.fn(() => of([]));
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectEnvironmentStateService).view(
          { ...github, projectApi: 'cloud' },
          legacy,
        ),
      ),
    ).rejects.toBe(SneatApiNotAuthenticatedError);
    expect(legacy).not.toHaveBeenCalled();
  });
});

describe('native environment discovery versus management authority', () => {
  const selected = { storeId: 'http-localhost:18989', projectId: 'demo' };
  const native = {
    ...response,
    scope: {
      storeId: 'local',
      projectId: 'demo',
      authorityId: 'agent',
      resolvedBranch: 'main',
    },
  };
  let auth: BehaviorSubject<{ status: string; user: { uid: string } }>;
  let api: {
    environmentState: ReturnType<typeof vi.fn>;
    environmentReference: ReturnType<typeof vi.fn>;
    environments: ReturnType<typeof vi.fn>;
  };
  let archived: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'reader' },
    });
    api = {
      environmentState: vi.fn(() => of(native)),
      environmentReference: vi.fn((ref: IProjectRef) => ({
        ...ref,
        storeId: ref.storeId.startsWith('http-') ? 'local' : ref.storeId,
      })),
      environments: vi.fn(() => of([{ id: 'dev' }])),
    };
    // A policy-governed reader may discover definitions, never private history.
    archived = vi.fn(() => throwError(() => ({ status: 403 })));
    TestBed.configureTestingModule({
      providers: [
        { provide: ProjectQueryApiService, useValue: api },
        { provide: ProjectItemVisibilityService, useValue: { archived } },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
      ],
    });
  });
  const service = () => TestBed.inject(ProjectEnvironmentStateService);
  const legacy = () =>
    of([{ id: 'must-not-fallback', title: 'Unexpected fallback' }]);

  it('uses the exact attested native branch for a governed reader, keeping complete state and mutation scope', async () => {
    const original = structuredClone(native);
    const view = await firstValueFrom(service().view(selected, legacy));
    expect(api.environmentState).toHaveBeenCalledWith(selected);
    expect(api.environments).toHaveBeenCalledExactlyOnceWith({
      ...selected,
      branch: 'main',
      projectApi: 'local',
    });
    expect(archived).not.toHaveBeenCalled();
    expect(
      view.items.filter((item) => !item.archived).map((item) => item.id),
    ).toEqual(['dev']);
    expect(view.items).toEqual([
      { id: 'prod', title: 'prod', archived: true },
      { id: 'dev', archived: false },
    ]);
    expect(view.state?.environments.map((item) => item.id)).toEqual([
      'prod',
      'dev',
    ]);
    expect(view.state?.savedOrder).toEqual(['prod', 'dev']);
    expect(view.state?.order).toEqual(['prod', 'dev']);
    expect(
      view.state?.environments.every((item) => item.archived === undefined),
    ).toBe(true);
    if (!view.state) throw new Error('Expected complete owning state');
    const mutation = service().mutation(view.state);
    expect(mutation.scope).toBe(view.state.scope);
    expect(mutation.scope).toEqual(native.scope);
    expect(mutation.ifRevision).toBe('r1');
    expect(mutation.operationId).toMatch(
      new RegExp(`^${native.scopeBinding}\\.`),
    );
    expect(native).toEqual(original);
  });

  it('accepts an empty active projection without dropping definitions or saved order', async () => {
    api.environments.mockReturnValue(of([]));
    const view = await firstValueFrom(service().view(selected, legacy));
    expect(view.items.every((item) => item.archived)).toBe(true);
    expect(view.state?.environments).toHaveLength(2);
    expect(view.state?.order).toEqual(['prod', 'dev']);
  });

  it('preserves explicit selected branch and transport when they match the provider attestation', async () => {
    const ref = {
      ...selected,
      branch: 'release/demo',
      projectApi: 'local' as const,
    };
    api.environmentState.mockReturnValue(
      of({
        ...native,
        scope: {
          ...native.scope,
          branch: ref.branch,
          projectApi: 'local',
          resolvedBranch: ref.branch,
        },
      }),
    );
    await firstValueFrom(service().view(ref, legacy));
    expect(api.environments).toHaveBeenCalledExactlyOnceWith(ref);
    expect(archived).not.toHaveBeenCalled();
  });

  it.each([
    { rows: null },
    { rows: {} },
    { rows: { items: [] } },
    { rows: [null] },
    { rows: [{ id: '' }] },
    { rows: [{ id: ' dev' }] },
    { rows: [{ id: 'dev ' }] },
    { rows: [{ id: '.' }] },
    { rows: [{ id: '..' }] },
    { rows: [{ id: 'a/b' }] },
    { rows: [{ id: 'a\\b' }] },
    { rows: [{ id: 'dev\n' }] },
    { rows: [{ id: 1 }] },
    { rows: [{ id: 'unknown' }] },
    { rows: [{ id: 'dev' }, { id: 'dev' }] },
  ])(
    'refuses malformed or out-of-snapshot discovery rather than publishing an unfiltered list: %j',
    async ({ rows }) => {
      api.environments.mockReturnValue(of(rows));
      await expect(
        firstValueFrom(service().view(selected, legacy)),
      ).rejects.toThrow('Active environments');
      expect(archived).not.toHaveBeenCalled();
    },
  );

  it.each([403, 409, 500])(
    'preserves native read failure %s, including branch drift',
    async (status) => {
      const failure = { status };
      api.environments.mockReturnValue(throwError(() => failure));
      await expect(
        firstValueFrom(service().view(selected, legacy)),
      ).rejects.toBe(failure);
      expect(archived).not.toHaveBeenCalled();
    },
  );

  it.each(['', ' main', 'main\n', null, 'x'.repeat(257)])(
    'refuses malformed resolved branch %j without guessing',
    async (resolvedBranch) => {
      api.environmentState.mockReturnValue(
        of({ ...native, scope: { ...native.scope, resolvedBranch } }),
      );
      await expect(
        firstValueFrom(service().view(selected, legacy)),
      ).rejects.toThrow('branch');
      expect(api.environments).not.toHaveBeenCalled();
      expect(archived).not.toHaveBeenCalled();
    },
  );

  it('refuses resolved branch drift from an explicit selection', async () => {
    api.environmentState.mockReturnValue(
      of({
        ...native,
        scope: { ...native.scope, branch: 'old', projectApi: 'local' },
      }),
    );
    await expect(
      firstValueFrom(
        service().view(
          { ...selected, branch: 'old', projectApi: 'local' },
          legacy,
        ),
      ),
    ).rejects.toThrow('branch');
    expect(api.environments).not.toHaveBeenCalled();
  });

  it('uses the normal non-Git projection without inferring management authority', async () => {
    const nonGit = {
      ...native,
      scope: { ...native.scope, resolvedBranch: undefined },
    };
    const original = structuredClone(nonGit);
    api.environmentState.mockReturnValue(of(nonGit));
    const view = await firstValueFrom(service().view(selected, legacy));
    expect(api.environments).toHaveBeenCalledExactlyOnceWith(selected);
    expect(archived).not.toHaveBeenCalled();
    expect(
      view.items.filter((item) => !item.archived).map((item) => item.id),
    ).toEqual(['dev']);
    expect(view.state?.environments.map((item) => item.id)).toEqual([
      'prod',
      'dev',
    ]);
    expect(view.state?.order).toEqual(['prod', 'dev']);
    expect(view.state?.savedOrder).toEqual(['prod', 'dev']);
    expect(view.state?.revision).toBe('r1');
    expect(view.state?.capabilities.canWriteOrder).toBe(false);
    expect(view.state?.capabilities.canCreateEnvironment).toBe(false);
    expect(nonGit).toEqual(original);
  });

  it('reveals a restored non-Git environment without altering the owning definitions or order', async () => {
    api.environmentState.mockReturnValue(
      of({ ...native, scope: { ...native.scope, resolvedBranch: undefined } }),
    );
    const hidden = await firstValueFrom(service().view(selected, legacy));
    api.environments.mockReturnValue(of([{ id: 'dev' }, { id: 'prod' }]));
    const restored = await firstValueFrom(service().view(selected, legacy));
    expect(hidden.items.find((item) => item.id === 'prod')?.archived).toBe(
      true,
    );
    expect(restored.items.every((item) => item.archived === false)).toBe(true);
    expect(restored.state).toEqual(hidden.state);
    expect(
      restored.state?.environments.find((item) => item.id === 'prod'),
    ).toEqual({ id: 'prod', title: 'prod' });
    expect(archived).not.toHaveBeenCalled();
  });

  it.each([403, 409, 500])(
    'keeps a non-Git normal-read refusal %s instead of falling back to management',
    async (status) => {
      api.environmentState.mockReturnValue(
        of({
          ...native,
          scope: { ...native.scope, resolvedBranch: undefined },
        }),
      );
      const failure = { status };
      api.environments.mockReturnValue(throwError(() => failure));
      await expect(
        firstValueFrom(service().view(selected, legacy)),
      ).rejects.toBe(failure);
      expect(api.environments).toHaveBeenCalledExactlyOnceWith(selected);
      expect(archived).not.toHaveBeenCalled();
    },
  );

  it.each([
    { rows: [{ id: 'unknown' }] },
    { rows: [{ id: 'dev' }, { id: 'dev' }] },
    { rows: [{ id: '../dev' }] },
  ])('refuses invalid non-Git active identities %j', async ({ rows }) => {
    api.environmentState.mockReturnValue(
      of({ ...native, scope: { ...native.scope, resolvedBranch: undefined } }),
    );
    api.environments.mockReturnValue(of(rows));
    await expect(
      firstValueFrom(service().view(selected, legacy)),
    ).rejects.toThrow('Active environments');
    expect(archived).not.toHaveBeenCalled();
  });

  it('discards a branchless read after a branch selection changes', async () => {
    api.environmentState.mockReturnValue(
      of({ ...native, scope: { ...native.scope, resolvedBranch: undefined } }),
    );
    const result = new Subject<unknown>();
    api.environments.mockReturnValue(result);
    const mutable: IProjectRef = { ...selected };
    const pending = firstValueFrom(service().view(mutable, legacy));
    Object.assign(mutable, { branch: 'main', projectApi: 'local' });
    result.next([{ id: 'dev' }]);
    await expect(pending).rejects.toThrow('selected project changed');
    expect(archived).not.toHaveBeenCalled();
  });

  it('refuses missing attestation for an explicitly selected branch', async () => {
    api.environmentState.mockReturnValue(
      of({
        ...native,
        scope: { ...native.scope, branch: 'main', resolvedBranch: undefined },
      }),
    );
    await expect(
      firstValueFrom(service().view({ ...selected, branch: 'main' }, legacy)),
    ).rejects.toThrow('branch');
    expect(api.environments).not.toHaveBeenCalled();
    expect(archived).not.toHaveBeenCalled();
  });

  it.each([
    { projectId: 'other' },
    { storeId: 'http-localhost:19999' },
    { branch: 'other' },
    { projectApi: 'cloud' as const },
    { spaceID: 'other' },
  ])(
    'discards an in-flight projection after selection changes: %j',
    async (change) => {
      const result = new Subject<unknown>();
      api.environments.mockReturnValue(result);
      const mutable = { ...selected };
      const pending = firstValueFrom(service().view(mutable, legacy));
      Object.assign(mutable, change);
      result.next([{ id: 'dev' }]);
      await expect(pending).rejects.toThrow('selected project changed');
    },
  );

  it('cancels an old actor projection and rereads owning state on account change', () => {
    const stale = new Subject<unknown>(),
      current = new Subject<unknown>();
    api.environments.mockReturnValueOnce(stale).mockReturnValueOnce(current);
    const values: string[][] = [];
    const subscription = service()
      .watch(selected, legacy)
      .subscribe((view) =>
        values.push(
          view.items.filter((item) => !item.archived).map((item) => item.id),
        ),
      );
    auth.next({ status: 'authenticated', user: { uid: 'next-reader' } });
    stale.next([{ id: 'prod' }]);
    expect(values).toEqual([]);
    expect(api.environmentState).toHaveBeenCalledTimes(2);
    current.next([{ id: 'dev' }]);
    expect(values).toEqual([['dev']]);
    subscription.unsubscribe();
  });

  it.each([
    { storeId: 'github.com', projectId: 'owner/repo' },
    {
      storeId: 'github.com',
      projectId: 'owner/repo',
      projectApi: 'cloud' as const,
    },
    { storeId: 'firestore', projectId: 'demo', spaceID: 'space' },
  ])(
    'retains strict owning catalog reads for non-native transport %j',
    async (ref) => {
      api.environmentState.mockReturnValue(
        of({ ...native, scope: { ...ref, authorityId: 'hosted' } }),
      );
      await expect(firstValueFrom(service().view(ref, legacy))).rejects.toEqual(
        { status: 403 },
      );
      expect(archived).toHaveBeenCalledExactlyOnceWith(ref, { required: true });
      expect(api.environments).not.toHaveBeenCalled();
    },
  );
});
