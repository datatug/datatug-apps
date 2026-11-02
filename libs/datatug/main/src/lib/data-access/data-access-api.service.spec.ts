import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { DatatugApiService } from '../services/base/datatug-api.service';
import { DataAccessApiService } from './data-access-api.service';
import {
  accessGrantFixture,
  accessObjectScopeFixture,
  accessProjectFixture,
  accessProtectionFixture,
} from './data-access.spec-helper';
import { AccessRequest, AccessResolution } from './data-access.models';

describe('DataAccessApiService', () => {
  let service: DataAccessApiService;
  let api: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    api = { get: vi.fn(), post: vi.fn() };
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: api }],
    });
    service = TestBed.inject(DataAccessApiService);
  });
  it('keeps project/catalog binding and refuses a response for another Space', async () => {
    api.get.mockReturnValue(of(accessProtectionFixture()));
    await service.protection(
      accessProjectFixture,
      'source1',
      new AbortController().signal,
    );
    const [endpoint, params] = api.get.mock.calls[0];
    expect(endpoint).toBe('datatug/access/protection');
    expect(params.get('spaceID')).toBe('space1');
    expect(params.get('projectId')).toBe('project1');
    expect(params.get('connectionId')).toBe('source1');
    const foreign = accessProtectionFixture();
    api.get.mockReturnValue(
      of({
        ...foreign,
        connection: { ...foreign.connection, space: 'space2' },
      }),
    );
    await expect(
      service.protection(
        accessProjectFixture,
        'source1',
        new AbortController().signal,
      ),
    ).rejects.toThrow('did not match');
  });
  it.each(['all', 'none', 'exact-v1'] as const)(
    'accepts the supported %s response posture without changing it',
    async (readPosture) => {
      const settings = accessProtectionFixture();
      const response = {
        ...settings,
        protection: { ...settings.protection, readPosture },
        objectScopes: [accessObjectScopeFixture()],
      };
      api.get.mockReturnValue(of(response));
      await expect(
        service.protection(
          accessProjectFixture,
          'source1',
          new AbortController().signal,
        ),
      ).resolves.toEqual(response);
      expect(api.post).not.toHaveBeenCalled();
    },
  );
  it('refuses an unknown response posture', async () => {
    const settings = accessProtectionFixture();
    api.get.mockReturnValue(
      of({
        ...settings,
        protection: { ...settings.protection, readPosture: 'exact-v2' },
      }),
    );
    await expect(
      service.protection(
        accessProjectFixture,
        'source1',
        new AbortController().signal,
      ),
    ).rejects.toThrow('did not match');
    expect(api.post).not.toHaveBeenCalled();
  });
  it.each([
    { baseline: [{ namespace: 'main', name: 'Customers' }] },
    { baseline: [] },
  ])(
    'retains the exact resolution baseline $baseline',
    async ({ baseline }) => {
      const settings = accessProtectionFixture();
      const subject = accessGrantFixture().grant.subject;
      const response: AccessResolution = {
        subject,
        connection: settings.connection,
        protection: { ...settings.protection, readPosture: 'exact-v1' },
        grants: [],
        serverTime: settings.serverTime,
        validUntil: '2026-10-30T14:00:30Z',
        exactRead: {
          version: 1,
          subject,
          connection: settings.connection,
          baseline,
        },
      };
      api.post.mockReturnValue(of(response));
      await expect(
        service.resolve(
          accessProjectFixture,
          'source1',
          'protection1',
          new AbortController().signal,
        ),
      ).resolves.toEqual(response);
    },
  );
  it('freezes a request and never retries a mutation under replacement credentials', async () => {
    const response = new Subject<ReturnType<typeof accessGrantFixture>>();
    api.post.mockReturnValue(response);
    const request: AccessRequest = {
      permissions: ['data.read'],
      scope: { connection: 'protection1', requires: [] },
      reason: 'Investigate',
      expiresAt: '2026-10-30T15:00:00Z',
    };
    const pending = service.request(
      accessProjectFixture,
      request,
      new AbortController().signal,
    );
    Object.assign(request, { reason: 'Changed after submission' });
    const [endpoint, body, options] = api.post.mock.calls[0];
    expect(endpoint).toBe('datatug/access/requests');
    expect(body.request.reason).toBe('Investigate');
    expect(body.request).not.toHaveProperty('subject');
    expect(options).toEqual({ retryUnauthorizedOnce: false });
    response.next(accessGrantFixture());
    await pending;
  });
  it('does not send an already-cancelled action and cancels pending reads', async () => {
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(
      service.decide(
        accessProjectFixture,
        accessGrantFixture(),
        'approve',
        '',
        cancelled.signal,
      ),
    ).rejects.toThrow();
    expect(api.post).not.toHaveBeenCalled();
    const response = new Subject();
    api.get.mockReturnValue(response);
    const active = new AbortController();
    const pending = service.protection(
      accessProjectFixture,
      'source1',
      active.signal,
    );
    const rejected = expect(pending).rejects.toThrow();
    active.abort();
    await rejected;
    expect(response.observed).toBe(false);
  });
  it('refuses mixed connection grant lists and foreign decision responses', async () => {
    api.get.mockReturnValue(
      of({
        grants: [accessGrantFixture()],
        serverTime: '2026-10-30T14:00:00Z',
      }),
    );
    await expect(
      service.requests(
        accessProjectFixture,
        'source1',
        'other',
        new AbortController().signal,
      ),
    ).rejects.toThrow('did not match');
    const changed = accessGrantFixture();
    api.post.mockReturnValue(
      of({ ...changed, grant: { ...changed.grant, id: 'other' } }),
    );
    await expect(
      service.decide(
        accessProjectFixture,
        changed,
        'approve',
        'Reviewed',
        new AbortController().signal,
      ),
    ).rejects.toThrow('another request');
    expect(api.post.mock.calls[0][1].expectedRevision).toBe(1);
    expect(api.post.mock.calls[0][0]).toBe(
      'datatug/access/grants/request1/approve',
    );
  });

  it('accepts exact server table choices without requiring them on older servers', async () => {
    api.get.mockReturnValue(
      of({
        ...accessProtectionFixture(),
        objectScopes: [accessObjectScopeFixture()],
      }),
    );
    const value = await service.protection(
      accessProjectFixture,
      'source1',
      new AbortController().signal,
    );
    expect(value.objectScopes).toEqual([accessObjectScopeFixture()]);
  });

  it.each(
    [
      [],
      [{ connection: 'foreign', requires: [] }],
      [{ ...accessObjectScopeFixture(), requires: ['unknown.scope'] }],
      [accessObjectScopeFixture(), accessObjectScopeFixture()],
      [
        {
          ...accessObjectScopeFixture(),
          objects: [
            { namespace: 'main', name: 'Customers' },
            { namespace: 'main', name: 'Other' },
          ],
        },
      ],
      Array.from({ length: 129 }, (_, i) => ({
        ...accessObjectScopeFixture(),
        objects: [{ namespace: 'main', name: `Table${i}` }],
      })),
    ].map((objectScopes) => ({ objectScopes })),
  )(
    'refuses invalid or ambiguous table catalog choices',
    async ({ objectScopes }) => {
      api.get.mockReturnValue(
        of({ ...accessProtectionFixture(), objectScopes }),
      );
      await expect(
        service.protection(
          accessProjectFixture,
          'source1',
          new AbortController().signal,
        ),
      ).rejects.toThrow('access scopes are unsupported');
    },
  );

  it('freezes the selected exact scope before awaiting a request response', async () => {
    const scope = accessObjectScopeFixture();
    const expected = structuredClone(scope);
    const response = new Subject<ReturnType<typeof accessGrantFixture>>();
    api.post.mockReturnValue(response);
    const pending = service.request(
      accessProjectFixture,
      {
        permissions: ['data.read'],
        scope,
        reason: 'Bounded investigation',
        expiresAt: '2026-10-30T15:00:00Z',
      },
      new AbortController().signal,
    );
    Object.assign(scope.objects?.[0] ?? {}, { name: 'Changed after submit' });
    expect(api.post.mock.calls[0][1].request.scope).toEqual(expected);
    const grant = accessGrantFixture();
    response.next({ ...grant, grant: { ...grant.grant, scope: expected } });
    await expect(pending).resolves.toMatchObject({
      grant: { scope: expected },
    });
  });

  it('never reports a changed request or decision scope as success', async () => {
    const original = accessGrantFixture();
    const exact = {
      ...original,
      grant: { ...original.grant, scope: accessObjectScopeFixture() },
    };
    api.post.mockReturnValue(of(original));
    await expect(
      service.request(
        accessProjectFixture,
        {
          permissions: ['data.read'],
          scope: exact.grant.scope,
          reason: 'Exact table',
          expiresAt: exact.grant.expiresAt,
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow('returned access scope changed');
    await expect(
      service.decide(
        accessProjectFixture,
        exact,
        'approve',
        '',
        new AbortController().signal,
      ),
    ).rejects.toThrow('changed the access scope');
  });

  it.each([
    { ...accessObjectScopeFixture(), requires: ['future.scope'] },
    { connection: 'protection1', requires: [], records: {} },
  ])(
    'refuses unsupported stored scope before rendering an approval',
    async (scope) => {
      const grant = accessGrantFixture();
      api.get.mockReturnValue(
        of({
          grants: [{ ...grant, grant: { ...grant.grant, scope } }],
          serverTime: '2026-10-30T14:00:00Z',
        }),
      );
      await expect(
        service.requests(
          accessProjectFixture,
          'source1',
          'protection1',
          new AbortController().signal,
        ),
      ).rejects.toThrow('did not match');
    },
  );
});
