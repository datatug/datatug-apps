import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, Subject, Subscription, of, throwError } from 'rxjs';
import { IProjectSummary } from '../../models/definition/project';
import { DatatugStoreFirestoreService } from '../repo/datatug-store.service.firestore';
import { ProjectQueryApiService } from './project-query-api.service';
import { emitAuthTokenRefresh } from '../../testing/firebase-auth-sequences.spec-helper';
import {
  SharedProjectSummaryService,
  SUMMARY_READ_TIMEOUT_MS,
} from './shared-project-summary.service';

/** Space-derived access is current backend authority, never raw document readability. */
describe('shared metadata backend authority and scope isolation', () => {
  const a = { storeId: 'firestore', spaceID: 'S1', projectId: 'same' };
  const b = { ...a, spaceID: 'S2' };
  let auth: BehaviorSubject<{
    status: string;
    user: { uid: string; providerId?: string } | null;
  }>;
  let streams: Subject<IProjectSummary | undefined>[];
  let backend: ReturnType<typeof vi.fn>;
  let raw: ReturnType<typeof vi.fn>;
  let service: SharedProjectSummaryService;
  let subscriptions: Subscription[];
  beforeEach(() => {
    auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'alice', providerId: 'google.com' },
    } as { status: string; user: { uid: string; providerId?: string } | null });
    streams = [];
    subscriptions = [];
    backend = vi.fn(() => {
      const stream = new Subject<IProjectSummary | undefined>();
      streams.push(stream);
      return stream;
    });
    raw = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: ProjectQueryApiService, useValue: { summary: backend } },
        {
          provide: DatatugStoreFirestoreService,
          useValue: { getSharedProjectSummary: raw },
        },
      ],
    });
    service = TestBed.inject(SharedProjectSummaryService);
  });
  afterEach(() => {
    subscriptions.forEach((subscription) => subscription.unsubscribe());
    vi.useRealTimers();
  });
  const summary = (title: string): IProjectSummary =>
    ({ title, access: 'protected' }) as IProjectSummary;

  it('shares only the exact immutable Space/project reference', () => {
    const av: unknown[] = [],
      bv: unknown[] = [];
    subscriptions.push(
      service.watch(a).subscribe((value) => av.push(value)),
      service.watch({ ...a }).subscribe(),
      service.watch(b).subscribe((value) => bv.push(value)),
    );
    expect(backend.mock.calls).toEqual([[a], [b]]);
    streams[1].next(summary('B'));
    streams[0].next(summary('A'));
    expect(av.at(-1)).toMatchObject({ id: 'same', title: 'A' });
    expect(bv.at(-1)).toMatchObject({ title: 'B' });
    expect(raw).not.toHaveBeenCalled();
  });

  it.each([401, 403, 409, 500])(
    'does not downgrade a backend %s refusal to raw rules or a personal project',
    (status) => {
      const values: unknown[] = [];
      subscriptions.push(
        service.watchStatus(a).subscribe((value) => values.push(value)),
      );
      streams[0].error({ status });
      expect(values.at(-1)).toEqual({ status: 'failed' });
      expect(raw).not.toHaveBeenCalled();
      expect(backend).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the held summary through a same-account token refresh and rechecks it quietly', () => {
    const stated = vi.fn(() => of(summary('Same')));
    backend = stated;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: ProjectQueryApiService, useValue: { summary: backend } },
      ],
    });
    service = TestBed.inject(SharedProjectSummaryService);
    const states: string[] = [];
    subscriptions.push(
      service.watchStatus(a).subscribe((value) => states.push(value.status)),
    );
    expect(states).toEqual(['pending', 'ready']);
    emitAuthTokenRefresh(
      auth,
      { uid: 'alice', providerId: 'google.com' },
      't2',
      't1',
    );
    emitAuthTokenRefresh(
      auth,
      { uid: 'alice', providerId: 'google.com' },
      't3',
      't2',
    );
    // One re-check per new token, no pending in between, and an unchanged answer emits nothing.
    expect(stated).toHaveBeenCalledTimes(3);
    expect(states).toEqual(['pending', 'ready']);
  });

  it('clears the held summary for another provider on the same account', () => {
    const values: unknown[] = [];
    subscriptions.push(
      service.watch(a).subscribe((value) => values.push(value)),
    );
    streams[0].next(summary('Before'));
    auth.next({
      status: 'authenticated',
      user: { uid: 'alice', providerId: 'github.com' },
    });
    expect(values.at(-1)).toBeUndefined();
    expect(backend).toHaveBeenCalledTimes(2);
  });

  it('fails when a token-refresh re-check is refused', () => {
    const alice = { uid: 'alice', providerId: 'google.com' };
    let refused = false;
    backend = vi.fn(() =>
      refused
        ? throwError(() => ({ status: 403 }))
        : of(summary('Current')),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: ProjectQueryApiService, useValue: { summary: backend } },
      ],
    });
    service = TestBed.inject(SharedProjectSummaryService);
    const states: string[] = [];
    subscriptions.push(
      service.watchStatus(a).subscribe((value) => states.push(value.status)),
    );
    expect(states.at(-1)).toBe('ready');
    refused = true;
    emitAuthTokenRefresh(auth, alice, 't2', 't1');
    expect(states).toEqual(['pending', 'ready', 'failed']);
  });

  it('never delivers the previous account summary after an account switch or signout', () => {
    const values: unknown[] = [];
    subscriptions.push(
      service.watch(a).subscribe((value) => values.push(value)),
    );
    streams[0].next(summary('Alice'));
    auth.next({ status: 'authenticated', user: { uid: 'bob' } });
    expect(values.at(-1)).toBeUndefined();
    streams[0].next(summary('Alice late'));
    expect(values.at(-1)).toBeUndefined();
    streams[1].next(summary('Bob'));
    expect(values.at(-1)).toMatchObject({ title: 'Bob' });
    auth.next({ status: 'notAuthenticated', user: null });
    streams[1].next(summary('Bob late'));
    expect(values.at(-1)).toBeUndefined();
  });

  it('invalidates held metadata after a grant-context change and fails closed on revoked authority', () => {
    const values: unknown[] = [];
    subscriptions.push(
      service.watch(a).subscribe((value) => values.push(value)),
    );
    streams[0].next(summary('Authorized'));
    service.invalidate(b);
    expect(backend).toHaveBeenCalledTimes(1);
    service.invalidate(a);
    expect(values.at(-1)).toBeUndefined();
    expect(backend).toHaveBeenCalledTimes(2);
    streams[1].error({ status: 403 });
    expect(values.at(-1)).toBeUndefined();
    expect(raw).not.toHaveBeenCalled();
  });

  it('has a bounded pending state and can accept a later current backend answer', async () => {
    vi.useFakeTimers();
    const values: unknown[] = [];
    subscriptions.push(
      service.watchStatus(a).subscribe((value) => values.push(value)),
    );
    await vi.advanceTimersByTimeAsync(SUMMARY_READ_TIMEOUT_MS);
    expect(values.at(-1)).toEqual({ status: 'failed' });
    streams[0].next(summary('Late current'));
    expect(values.at(-1)).toMatchObject({
      status: 'ready',
      summary: { title: 'Late current' },
    });
  });

  it('projects safe metadata including coordination and clone provenance without private ownership', () => {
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
    const values: unknown[] = [];
    subscriptions.push(
      service.watch(a).subscribe((value) => values.push(value)),
    );
    streams[0].next({
      ...summary('Safe'),
      cloneSource,
      dedicatedSpace: true,
      userIDs: ['private'],
      coordination: {
        endpoint: 'https://coord.example.test',
        namespace: 'S1',
        token: 'secret',
      },
    } as unknown as IProjectSummary);
    expect(values.at(-1)).toEqual({
      id: 'same',
      title: 'Safe',
      access: 'protected',
      cloneSource,
      dedicatedSpace: true,
      coordination: { endpoint: 'https://coord.example.test', namespace: 'S1' },
    });
  });

  it('rejects malformed identity before any backend or document read', () => {
    let error: unknown;
    service
      .watch({ ...a, spaceID: 'bad/space' })
      .subscribe({ error: (value) => (error = value) });
    expect(error).toEqual(new Error('Invalid shared project reference'));
    expect(backend).not.toHaveBeenCalled();
    expect(raw).not.toHaveBeenCalled();
  });
  it('releases replay when its last subscriber leaves and starts a fresh backend read on reopening', () => {
    const values: unknown[] = [];
    const old = service.watch(a).subscribe((value) => values.push(value));
    streams[0].next(summary('Old'));
    old.unsubscribe();
    subscriptions.push(
      service.watch(a).subscribe((value) => values.push(value)),
    );
    expect(backend).toHaveBeenCalledTimes(2);
    expect(values.at(-1)).toBeUndefined();
    streams[0].next(summary('Old late'));
    expect(values.at(-1)).toBeUndefined();
    streams[1].next(summary('New'));
    expect(values.at(-1)).toMatchObject({ title: 'New' });
  });
  it('remains pending through session restoration and begins only after current authentication', () => {
    auth.next({ status: 'authenticating', user: null });
    const values: unknown[] = [];
    subscriptions.push(
      service.watchStatus(a).subscribe((value) => values.push(value)),
    );
    auth.next({ status: 'authenticating', user: { uid: 'alice' } });
    expect(backend).not.toHaveBeenCalled();
    expect(values.at(-1)).toEqual({ status: 'pending' });
    auth.next({ status: 'authenticated', user: { uid: 'alice' } });
    streams[0].next(summary('Restored'));
    expect(values.at(-1)).toMatchObject({
      status: 'ready',
      summary: { title: 'Restored' },
    });
  });
  it('fails closed for absent or malformed backend metadata', () => {
    const values: unknown[] = [];
    subscriptions.push(
      service.watchStatus(a).subscribe((value) => values.push(value)),
    );
    streams[0].next(undefined);
    expect(values.at(-1)).toEqual({ status: 'failed' });
    service.invalidate(a);
    streams[1].next({
      title: 'Bad',
      coordination: { endpoint: 'https://coord.example.test' },
    } as unknown as IProjectSummary);
    expect(values.at(-1)).toEqual({ status: 'failed' });
    expect(raw).not.toHaveBeenCalled();
  });
  it('never changes an answered read to a timeout failure', async () => {
    vi.useFakeTimers();
    const values: unknown[] = [];
    subscriptions.push(
      service.watchStatus(a).subscribe((value) => values.push(value)),
    );
    streams[0].next(summary('Current'));
    await vi.advanceTimersByTimeAsync(SUMMARY_READ_TIMEOUT_MS + 1);
    expect(values.at(-1)).toMatchObject({
      status: 'ready',
      summary: { title: 'Current' },
    });
  });
});
