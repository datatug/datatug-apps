import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { DatatugApiService } from '../base/datatug-api.service';
import { ProjectFavoritesService } from './project-favorites.service';

describe('ProjectFavoritesService', () => {
  const ref = { storeId: 'github.com', projectId: 'demo@owner@folder' };
  const item = { type: 'board' as const, id: 'northwind', createdAt: '2026-10-27T12:00:00Z' };
  const auth = new BehaviorSubject({ status: 'authenticated', user: { uid: 'alice', isAnonymous: false } });
  let service: ProjectFavoritesService;
  let post: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    auth.next({ status: 'authenticated', user: { uid: 'alice', isAnonymous: false } });
    post = vi.fn(() => of({ items: [] }));
    TestBed.configureTestingModule({ providers: [
      { provide: SneatAuthStateService, useValue: { authState: auth } },
      { provide: DatatugApiService, useValue: { post } },
    ] });
    service = TestBed.inject(ProjectFavoritesService);
  });
  it('keeps the confirmed state and explains when a new target cannot be verified', async () => {
    service.load(ref);
    post.mockReturnValueOnce(throwError(() => ({ status: 409, error: { code: 'favorite_target_unavailable' } })));
    expect(await service.set(ref, 'board', 'northwind', true)).toBe(false);
    expect(service.contains(ref, 'board', 'northwind')).toBe(false);
    expect(service.state(ref)?.saving).toBe(false);
    expect(service.state(ref)?.error).toContain('Reopen it');
    expect(service.state(ref)?.error).not.toContain('GitHub access');
  });
  it('keeps Firebase guest sessions in browser favorites without account API reads', () => {
    auth.next({ status: 'authenticated', user: { uid: 'guest', isAnonymous: true } });
    service.load(ref);
    expect(service.actor()).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });
  it('waits for server confirmation, preserves errors and isolates branch and actor', async () => {
    service.load(ref);
    const save = new Subject<{ items: typeof item[] }>();
    post.mockReturnValueOnce(save);
    const pending = service.set(ref, 'board', 'northwind', true);
    expect(service.state(ref)?.saving).toBe(true);
    expect(service.contains(ref, 'board', 'northwind')).toBe(false);
    expect(await service.set(ref, 'query', 'q', true)).toBe(false);
    save.next({ items: [item] }); save.complete();
    expect(await pending).toBe(true);
    expect(service.contains(ref, 'board', 'northwind')).toBe(true);
    expect(service.contains({ ...ref, branch: 'other' }, 'board', 'northwind')).toBe(false);
    post.mockReturnValueOnce(throwError(() => new Error('offline')));
    expect(await service.set(ref, 'board', 'northwind', false)).toBe(false);
    expect(service.contains(ref, 'board', 'northwind')).toBe(true);
    expect(service.state(ref)?.error).toContain('Could not save');
    auth.next({ status: 'authenticated', user: { uid: 'bob', isAnonymous: false } });
    expect(service.contains(ref, 'board', 'northwind')).toBe(false);
    expect(localStorage.length).toBe(0);
  });
  it('fences a late read and write across sign-out and return as the same user', async () => {
    const read = new Subject<{ items: typeof item[] }>();
    post.mockReturnValueOnce(read);
    service.load(ref);
    auth.next({ status: 'notAuthenticated', user: { uid: '', isAnonymous: false } });
    expect(read.observed).toBe(false);
    auth.next({ status: 'authenticated', user: { uid: 'alice', isAnonymous: false } });
    service.load(ref);
    read.next({ items: [item] });
    expect(service.contains(ref, 'board', 'northwind')).toBe(false);
    const save = new Subject<{ items: typeof item[] }>();
    post.mockReturnValueOnce(save);
    const pending = service.set(ref, 'board', 'northwind', true);
    auth.next({ status: 'authenticated', user: { uid: 'bob', isAnonymous: false } });
    expect(save.observed).toBe(false);
    save.next({ items: [item] }); save.complete();
    expect(await pending).toBe(false);
    expect(service.state(ref)).toBeUndefined();
  });
  it('offers explicit retry after a read failure and never sends local-agent preferences', () => {
    post.mockReturnValueOnce(throwError(() => new Error('denied')));
    service.load(ref);
    expect(service.state(ref)?.status).toBe('error');
    service.load(ref, true);
    expect(service.state(ref)?.status).toBe('ready');
    service.load({ ...ref, projectApi: 'local' });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledWith('datatug/favorites/list', { expectedActor: 'alice', project: { ...ref, spaceID: '', projectApi: '', branch: '' } });
  });
  it('explains capacity without discarding confirmed favorites', async () => {
    post.mockReturnValueOnce(of({ items: [item] }));
    service.load(ref);
    post.mockReturnValueOnce(throwError(() => ({ status: 409, error: { code: 'favorites_limit' } })));
    expect(await service.set(ref, 'query', 'q', true)).toBe(false);
    expect(service.state(ref)?.error).toContain('Remove a favorite');
    expect(service.contains(ref, 'board', 'northwind')).toBe(true);
  });
});
