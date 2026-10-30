import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { DatatugApiService } from '../services/base/datatug-api.service';
import { DataAccessApiService } from './data-access-api.service';
import {
  accessGrantFixture,
  accessProjectFixture,
  accessProtectionFixture,
} from './data-access.spec-helper';
import { AccessRequest } from './data-access.models';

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
});
