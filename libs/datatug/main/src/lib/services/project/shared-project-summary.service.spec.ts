import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import {
  emitAuthRestore,
  emitAuthTokenRefresh,
} from '../../testing/firebase-auth-sequences.spec-helper';
import {
  SharedProjectSummaryService,
  SUMMARY_READ_TIMEOUT_MS,
} from './shared-project-summary.service';
import { DatatugStoreFirestoreService } from '../repo/datatug-store.service.firestore';
import { IProjectSummary } from '../../models/definition/project';
import { ProjectQueryApiService } from './project-query-api.service';

describe('shared metadata auth and scope isolation', () => {
  const a = { storeId: 'firestore', spaceID: 'S1', projectId: 'same' };
  const b = { ...a, spaceID: 'S2' };
  let auth: BehaviorSubject<{
    status: string;
    user: { uid: string; providerId?: string } | null;
  }>;
  let streams: Subject<IProjectSummary | undefined>[];
  let read: ReturnType<typeof vi.fn>;
  let service: SharedProjectSummaryService;
  let backendSummary: (...args: unknown[]) => unknown;
  beforeEach(() => {
    auth = new BehaviorSubject<{
      status: string;
      user: { uid: string; providerId?: string } | null;
    }>({
      status: 'authenticated',
      user: { uid: 'alice', providerId: 'google.com' },
    });
    streams = [];
    read = vi.fn(() => {
      const s = new Subject<IProjectSummary | undefined>();
      streams.push(s);
      return s;
    });
    backendSummary = vi.fn(() => throwError(() => ({ status: 403 })));
    TestBed.configureTestingModule({
      providers: [
        SharedProjectSummaryService,
        { provide: ProjectQueryApiService, useValue: { summary: (...args: unknown[]) => backendSummary(...args),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        {
          provide: DatatugStoreFirestoreService,
          useValue: { getSharedProjectSummary: read },
        },
      ],
    });
    service = TestBed.inject(SharedProjectSummaryService);
  });
  it('keeps same-ID Space watches separate and shares only the exact scope', () => {
    const av: unknown[] = [],
      bv: unknown[] = [];
    service.watch(a).subscribe((v) => av.push(v));
    service.watch(a).subscribe();
    service.watch(b).subscribe((v) => bv.push(v));
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls).toEqual([[a], [b]]);
    streams[1].next({ id: 'same', title: 'B', access: 'protected' });
    streams[0].next({ id: 'same', title: 'A', access: 'protected' });
    expect(av.at(-1)).toMatchObject({ title: 'A' });
    expect(bv.at(-1)).toMatchObject({ title: 'B' });
  });
  it('clears and cancels old reads at sign-out, rejects late delivery, then rereads on sign-in', () => {
    const values: unknown[] = [];
    service.watch(a).subscribe((v) => values.push(v));
    streams[0].next({ id: 'same', title: 'A', access: 'protected' });
    auth.next({ status: 'notAuthenticated', user: null });
    expect(values.at(-1)).toBeUndefined();
    streams[0].next({ id: 'same', title: 'late secret', access: 'protected' });
    expect(values.at(-1)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    auth.next({ status: 'authenticated', user: { uid: 'bob' } });
    expect(read).toHaveBeenCalledTimes(2);
    expect(values.at(-1)).toBeUndefined();
  });
  it('same UID provider/session transition clears metadata and starts a fresh rules read', () => {
    const values: unknown[] = [];
    service.watch(a).subscribe((v) => values.push(v));
    streams[0].next({ id: 'same', title: 'A', access: 'protected' });
    auth.next({
      status: 'authenticated',
      user: { uid: 'alice', providerId: 'github.com' },
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(values.at(-1)).toBeUndefined();
    streams[0].next({ id: 'same', title: 'old session', access: 'protected' });
    expect(values.at(-1)).toBeUndefined();
  });
  it('permission failure clears metadata without poisoning future authenticated reads', () => {
    const values: unknown[] = [];
    service.watch(a).subscribe((v) => values.push(v));
    streams[0].next({ id: 'same', title: 'A', access: 'protected' });
    streams[0].error({ code: 'permission-denied' });
    expect(values.at(-1)).toBeUndefined();
    auth.next({ status: 'authenticated', user: { uid: 'alice' } });
    expect(read).toHaveBeenCalledTimes(2);
    streams[1].next({
      id: 'same',
      title: 'Allowed again',
      access: 'protected',
    });
    expect(values.at(-1)).toMatchObject({ title: 'Allowed again' });
  });
  it('releases the watch and retained replay when the last subscriber leaves', () => {
    const s = service.watch(a).subscribe();
    streams[0].next({ id: 'same', title: 'Old', access: 'protected' });
    s.unsubscribe();
    expect(streams[0].observed).toBe(false);
    const values: unknown[] = [];
    service.watch(a).subscribe((v) => values.push(v));
    expect(read).toHaveBeenCalledTimes(2);
    expect(values).toEqual([undefined]);
  });
  it.each([
    { ...a, spaceID: '' },
    { ...a, spaceID: '../S1' },
    { ...a, storeId: 'github.com' },
  ])('rejects malformed shared ref before reads', (ref) => {
    let error: unknown;
    service.watch(ref).subscribe({ error: (e) => (error = e) });
    expect(error).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
  });

  describe('a private DataTug Cloud project (not rules-readable metadata)', () => {
    it('falls back to the backend project_summary and keeps dedicatedSpace', () => {
      const summary = vi.fn(() => of({ id: 'same', title: 'My first project', access: 'private', dedicatedSpace: true,
        }),
      );
      backendSummary = summary;
      const values: unknown[] = [];
      service.watch(a).subscribe((v) => values.push(v));
      streams[0].error({ code: 'permission-denied' });
      expect(summary).toHaveBeenCalledWith(a);
      expect(values.at(-1)).toEqual({ id: 'same', title: 'My first project', access: 'private', dedicatedSpace: true,
      });
    });

    it('retains verified source commit and declared version on a fresh summary read', () => {
      const cloneSource = {
        repositoryID: 12,
        owner: 'datatug',
        name: 'demo',
        folder: 'demo-project-1',
        branch: 'main',
        commit: 'a'.repeat(40),
        tree: 'b'.repeat(40),
        version: '1.2.3',
        versionStatus: 'declared',
      };
      backendSummary = vi.fn(() =>
        of({ title: 'Copied demo', access: 'private', cloneSource }),
      );
      const values: unknown[] = [];
      service.watch(a).subscribe((value) => values.push(value));
      streams[0].error({ code: 'permission-denied' });
      expect(values.at(-1)).toMatchObject({
        title: 'Copied demo',
        cloneSource,
      });
    });

    it('stays unavailable when the backend refuses too', () => {
      const values: unknown[] = [];
      service.watch(a).subscribe((v) => values.push(v));
      streams[0].error({ code: 'permission-denied' });
      expect(values.at(-1)).toBeUndefined();
    });

    it('re-reads the backend summary once, silently, on a token refresh, and keeps the Firestore read untouched', () => {
      const alice = { uid: 'alice', providerId: 'google.com' };
      const cloud = { id: 'same', title: 'My first project', access: 'private', dedicatedSpace: true,
      };
      const summary = vi.fn(() => of(cloud));
      backendSummary = summary;
      const states: string[] = [];
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      streams[0].error({ code: 'permission-denied' });
      expect(states).toEqual(['pending', 'ready']);
      expect(summary).toHaveBeenCalledTimes(1);
      emitAuthTokenRefresh(auth, alice, 't2', 't1');
      // Exactly one backend re-read, no Firestore re-read, and no pending (an unchanged answer emits nothing).
      expect(summary).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledTimes(1);
      expect(states).toEqual(['pending', 'ready']);
    });

    it('restarts only the quiet re-check when another same-user token arrives during it', () => {
      const alice = { uid: 'alice', providerId: 'google.com' };
      const replies: Subject<unknown>[] = [];
      let first = true;
      backendSummary = vi.fn(() => {
        if (first) {
          first = false;
          return of({ id: 'same', title: 'Before', access: 'private', dedicatedSpace: true,
          });
        }
        const reply = new Subject<unknown>();
        replies.push(reply);
        return reply;
      });
      const states: string[] = [];
      const titles: (string | undefined)[] = [];
      service.watchStatus(a).subscribe((v) => {
        states.push(v.status);
        if (v.status === 'ready') titles.push(v.summary.title);
      });
      streams[0].error({ code: 'permission-denied' });
      expect(states).toEqual(['pending', 'ready']);
      // A refresh starts the quiet re-check; a forced refresh (after a 401) lands before it answers.
      emitAuthTokenRefresh(auth, alice, 't2', 't1');
      emitAuthTokenRefresh(auth, alice, 't3', 't2');
      expect(replies).toHaveLength(2);
      expect(replies[0].observed).toBe(false);
      expect(read).toHaveBeenCalledTimes(1);
      expect(states).toEqual(['pending', 'ready']);
      replies[1].next({ id: 'same', title: 'After', access: 'private', dedicatedSpace: true,
      });
      // One final answer, and no pending in between.
      expect(states).toEqual(['pending', 'ready', 'ready']);
      expect(titles).toEqual(['Before', 'After']);
    });

    it('surfaces failed when the backend refuses the re-read at refresh time (revoked access)', () => {
      const alice = { uid: 'alice', providerId: 'google.com' };
      let refused = false;
      backendSummary = vi.fn(() =>
        refused
          ? throwError(() => ({ status: 403 }))
          : of({ id: 'same', title: 'My first project', access: 'private', dedicatedSpace: true,
            }),
      );
      const states: string[] = [];
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      streams[0].error({ code: 'permission-denied' });
      expect(states.at(-1)).toBe('ready');
      refused = true;
      emitAuthTokenRefresh(auth, alice, 't2', 't1');
      expect(states).toEqual(['pending', 'ready', 'failed']);
    });

    it('emits a changed backend summary from the re-read', () => {
      const alice = { uid: 'alice', providerId: 'google.com' };
      let title = 'Before';
      backendSummary = vi.fn(() => of({ id: 'same', title, access: 'private', dedicatedSpace: true }),
      );
      const titles: (string | undefined)[] = [];
      service.watch(a).subscribe((v) => titles.push(v?.title));
      streams[0].error({ code: 'permission-denied' });
      title = 'After';
      emitAuthTokenRefresh(auth, alice, 't2', 't1');
      expect(titles).toEqual([undefined, 'Before', 'After']);
    });
  });
  describe('watchStatus', () => {
    it('is pending through the whole Firebase restore, never failed, then ready on the summary', () => {
      auth.next({ status: 'authenticating', user: null });
      const states: string[] = [];
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      emitAuthRestore(auth, { uid: 'u' });
      expect(states).not.toContain('failed');
      expect(states.at(-1)).toBe('pending');
      streams.at(-1)?.next({ id: 'same', title: 'A', access: 'protected' });
      expect(states.at(-1)).toBe('ready');
    });

    it('keeps the held summary through the real Firebase token refresh and surfaces a later failure', () => {
      const states: string[] = [];
      const alice = { uid: 'alice', providerId: 'google.com' };
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      streams[0].next({ id: 'same', title: 'A', access: 'protected' });
      expect(states).toEqual(['pending', 'ready']);
      emitAuthTokenRefresh(auth, alice, 't2', 't1');
      emitAuthTokenRefresh(auth, alice, 't3', 't2');
      // Not one emission: the board that is open never sees a pending or failed state.
      expect(states).toEqual(['pending', 'ready']);
      streams.at(-1)?.error({ code: 'permission-denied' });
      expect(states.at(-1)).toBe('failed');
    });

    it('keeps the Firestore listener subscribed through a token refresh, and reads again only for a summary it lacks', () => {
      const alice = { uid: 'alice', providerId: 'google.com' };
      const summaries: (string | undefined)[] = [];
      service.watch(a).subscribe((v) => summaries.push(v?.title));
      expect(read).toHaveBeenCalledTimes(1);
      streams[0].next({ id: 'same', title: 'A', access: 'protected' });
      // Mid-refresh (authenticating with the same user) the held read is still listening.
      auth.next({
        status: 'authenticating',
        user: alice,
        token: 't1',
        loadingPhase: 'getting-token',
      } as never);
      expect(streams[0].observed).toBe(true);
      auth.next({ status: 'authenticated', user: alice, token: 't2' } as never);
      emitAuthTokenRefresh(auth, alice, 't3', 't2');
      expect(read).toHaveBeenCalledTimes(1);
      expect(streams[0].observed).toBe(true);
      // The same listener keeps delivering after the refresh.
      streams[0].next({ id: 'same', title: 'A2', access: 'protected' });
      expect(summaries).toEqual([undefined, 'A', 'A2']);
    });

    it('reads again on the new token when the read had not produced a summary', () => {
      const alice = { uid: 'alice', providerId: 'google.com' };
      service.watchStatus(a).subscribe();
      emitAuthTokenRefresh(auth, alice, 't2', 't1');
      // The read made before the refresh never answered: the authenticated state re-reads with the new token.
      expect(read).toHaveBeenCalledTimes(2);
      expect(streams[0].observed).toBe(false);
      expect(streams[1].observed).toBe(true);
    });

    it('drops the held read at once for a missing user, even mid-refresh', () => {
      const states: string[] = [];
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      streams[0].next({ id: 'same', title: 'A', access: 'protected' });
      auth.next({ status: 'authenticating', user: null } as never);
      expect(states.at(-1)).toBe('pending');
      expect(streams[0].observed).toBe(false);
    });

    it('drops the held summary for another user and for a sign-out', () => {
      const states: string[] = [];
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      streams[0].next({ id: 'same', title: 'A', access: 'protected' });
      auth.next({ status: 'authenticated', user: { uid: 'bob' } });
      expect(states.at(-1)).toBe('pending');
      streams.at(-1)?.next({ id: 'same', title: 'B', access: 'protected' });
      expect(states.at(-1)).toBe('ready');
      auth.next({ status: 'notAuthenticated', user: null });
      expect(states.at(-1)).toBe('pending');
      auth.next({ status: 'authenticated', user: { uid: 'bob' } });
      expect(states.at(-1)).toBe('pending');
    });

    it('is failed when both the rules read and the backend read fail', () => {
      const states: string[] = [];
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      expect(states).toEqual(['pending']);
      streams[0].error({ code: 'permission-denied' });
      expect(states.at(-1)).toBe('failed');
    });

    it('is failed when the project has no readable summary document', () => {
      const states: string[] = [];
      service.watchStatus(a).subscribe((v) => states.push(v.status));
      streams[0].next(undefined);
      expect(states.at(-1)).toBe('failed');
    });

    it('is failed at the timeout, but keeps listening so a late summary still becomes ready', () => {
      vi.useFakeTimers();
      try {
        const states: string[] = [];
        service.watchStatus(a).subscribe((v) => states.push(v.status));
        vi.advanceTimersByTime(SUMMARY_READ_TIMEOUT_MS + 1);
        expect(states.at(-1)).toBe('failed');
        expect(streams[0].observed).toBe(true);
        vi.advanceTimersByTime(5000);
        streams[0].next({ id: 'same', title: 'Late', access: 'protected' });
        expect(states.at(-1)).toBe('ready');
      } finally {
        vi.useRealTimers();
      }
    });

    it('is not failed by the timer once the read has answered', () => {
      vi.useFakeTimers();
      try {
        const states: string[] = [];
        service.watchStatus(a).subscribe((v) => states.push(v.status));
        streams[0].next({ id: 'same', title: 'A', access: 'protected' });
        vi.advanceTimersByTime(SUMMARY_READ_TIMEOUT_MS * 2);
        expect(states).toEqual(['pending', 'ready']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('is failed when no answer comes within the read timeout', () => {
      vi.useFakeTimers();
      try {
        const states: string[] = [];
        service.watchStatus(a).subscribe((v) => states.push(v.status));
        vi.advanceTimersByTime(SUMMARY_READ_TIMEOUT_MS - 1);
        expect(states).toEqual(['pending']);
        vi.advanceTimersByTime(2);
        expect(states.at(-1)).toBe('failed');
      } finally {
        vi.useRealTimers();
      }
    });
  });

});
