import { TestBed } from '@angular/core/testing';
import { Firestore } from 'firebase/firestore';
import { Subject, of } from 'rxjs';
import { IProjectSummary } from '../../models/definition/project';
import {
  DatatugStoreFirestoreService,
  FIRESTORE_PROJECTS_COLLECTION,
} from './datatug-store.service.firestore';

const { docMock, docDataMock, docSnapshotsMock } = vi.hoisted(() => ({
  docMock: vi.fn<(...args: unknown[]) => { path: string }>(() => ({
    path: 'stub',
  })),
  docDataMock: vi.fn(),
  docSnapshotsMock: vi.fn(),
}));

vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: (...args: unknown[]) => docMock(...args),
}));

vi.mock('./firestore-observables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./firestore-observables')>()),
  docData: (...args: unknown[]) => docDataMock(...args),
  docSnapshots: (...args: unknown[]) => docSnapshotsMock(...args),
}));

describe('DatatugStoreFirestoreService.getProjectSummary', () => {
  let service: DatatugStoreFirestoreService;

  beforeEach(() => {
    docMock.mockClear();
    docDataMock.mockClear();
    TestBed.configureTestingModule({
      providers: [
        DatatugStoreFirestoreService,
        { provide: Firestore, useValue: {} },
      ],
    });
    service = TestBed.inject(DatatugStoreFirestoreService);
  });

  it('watches the cloud project record and adds the project id', () => {
    // A Subject, not of(...): the summary must arrive after the caller has
    // subscribed, the way Firestore emits.
    const project$ = new Subject<IProjectSummary | undefined>();
    docDataMock.mockReturnValue(project$.asObservable());

    const received: (IProjectSummary | undefined)[] = [];
    service
      .getProjectSummary('X91FirPb')
      .subscribe((summary) => received.push(summary));

    expect(docMock).toHaveBeenCalledWith(
      expect.anything(),
      FIRESTORE_PROJECTS_COLLECTION,
      'X91FirPb',
    );

    project$.next({ title: 'Project 1' } as IProjectSummary);

    // The record itself has no `id` field (the document id is the project id),
    // so the summary carries it — pages and caches key off it.
    expect(received).toEqual([{ title: 'Project 1', id: 'X91FirPb' }]);
  });

  it('reads nested items only from the global extension project', () => {
    docSnapshotsMock.mockReturnValue(of({ exists: () => false }));
    const values: unknown[] = [];
    service
      .watchProjectItem('same', '/queries/~')
      .subscribe((v) => values.push(v));
    expect(docMock.mock.calls).toEqual([
      [expect.anything(), 'ext/datatug/projects/same/queries/~'],
    ]);
    expect(values).toEqual([null]);
    expect(docDataMock).not.toHaveBeenCalled();
  });

  it('emits undefined for a project record that does not exist', () => {
    docDataMock.mockReturnValue(of(undefined));

    const received: (IProjectSummary | undefined)[] = [];
    service
      .getProjectSummary('missing')
      .subscribe((summary) => received.push(summary));

    expect(received).toEqual([undefined]);
  });

  it('rejects an empty project id without touching Firestore', () => {
    let error: unknown;
    service.getProjectSummary('').subscribe({ error: (err) => (error = err) });

    expect(error).toBe('projectId is a required parameter');
    expect(docMock).not.toHaveBeenCalled();
  });
});

describe('Space-owned project metadata path', () => {
  let service: DatatugStoreFirestoreService;
  beforeEach(() => {
    docMock.mockClear();
    docDataMock.mockClear();
    TestBed.configureTestingModule({
      providers: [
        DatatugStoreFirestoreService,
        { provide: Firestore, useValue: {} },
      ],
    });
    service = TestBed.inject(DatatugStoreFirestoreService);
  });
  it('reads two Spaces and the private extension separately using the released DTO fields', () => {
    docDataMock.mockReturnValue(
      of({
        title: 'Shared',
        access: 'protected',
        created: { at: '2026-10-06T00:00:00Z' },
      }),
    );
    const values: unknown[] = [];
    for (const spaceID of ['S1', 'S2'])
      service
        .getSharedProjectSummary({
          storeId: 'firestore',
          spaceID,
          projectId: 'same',
        })
        .subscribe((v) => values.push(v));
    service.getProjectSummary('same').subscribe();
    expect(docMock.mock.calls).toEqual([
      [expect.anything(), 'spaces/S1/ext/datatug/projects/same'],
      [expect.anything(), 'spaces/S2/ext/datatug/projects/same'],
      [expect.anything(), 'ext/datatug/projects', 'same'],
    ]);
    expect(values).toEqual([
      { id: 'same', title: 'Shared', access: 'protected' },
      { id: 'same', title: 'Shared', access: 'protected' },
    ]);
  });
  it('keeps the dedicated-Space mark of a DataTug Cloud project', () => {
    docDataMock.mockReturnValue(of({ title: 'Cloud', access: 'protected', dedicatedSpace: true }));
    const values: unknown[] = [];
    service
      .getSharedProjectSummary({ storeId: 'firestore', spaceID: 'S1', projectId: 'same' })
      .subscribe((v) => values.push(v));
    expect(values).toEqual([{ id: 'same', title: 'Cloud', access: 'protected', dedicatedSpace: true }]);
  });
  it('missing shared data does not try a private record', () => {
    docDataMock.mockReturnValue(of(undefined));
    const values: unknown[] = [];
    service
      .getSharedProjectSummary({
        storeId: 'firestore',
        spaceID: 'S1',
        projectId: 'same',
      })
      .subscribe((v) => values.push(v));
    expect(values).toEqual([undefined]);
    expect(docMock).toHaveBeenCalledTimes(1);
  });
  it('preserves only the public coordinator descriptor from shared metadata', () => {
    docDataMock.mockReturnValue(
      of({
        title: 'Shared',
        access: 'protected',
        userIDs: ['private-owner'],
        coordination: {
          endpoint: 'https://coordinator.example.test',
          namespace: 'team',
          token: 'must-not-propagate',
        },
      }),
    );
    const values: unknown[] = [];
    service
      .getSharedProjectSummary({
        storeId: 'firestore',
        spaceID: 'S1',
        projectId: 'P1',
      })
      .subscribe((value) => values.push(value));
    expect(values).toEqual([
      {
        id: 'P1',
        title: 'Shared',
        access: 'protected',
        coordination: {
          endpoint: 'https://coordinator.example.test',
          namespace: 'team',
        },
      },
    ]);
  });
  it('rejects malformed coordinator metadata instead of guessing a namespace', () => {
    docDataMock.mockReturnValue(
      of({
        title: 'Shared',
        access: 'protected',
        coordination: { endpoint: 'https://coordinator.example.test' },
      }),
    );
    let error: unknown;
    service
      .getSharedProjectSummary({
        storeId: 'firestore',
        spaceID: 'S1',
        projectId: 'P1',
      })
      .subscribe({ error: (value) => (error = value) });
    expect(error).toEqual(new Error('Invalid project coordinator metadata'));
  });
  it.each(['', '../S1', 'x/y'])(
    'invalid Space %s cannot touch storage',
    (spaceID) => {
      service
        .getSharedProjectSummary({
          storeId: 'firestore',
          spaceID,
          projectId: 'same',
        })
        .subscribe({ error: () => undefined });
      expect(docMock).not.toHaveBeenCalled();
    },
  );
});
