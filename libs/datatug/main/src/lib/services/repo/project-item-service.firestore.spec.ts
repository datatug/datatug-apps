import { Firestore } from 'firebase/firestore';
import { of } from 'rxjs';
import { IProjItemBrief } from '../../models/definition/project';
import { ProjectItemService } from './project-item-service';
import { StoreApiService } from './store-api.service';

const { paths, snapshots } = vi.hoisted(() => ({
  paths: [] as string[],
  snapshots: vi.fn(),
}));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  collection: (parent: { path?: string }, name: string) => ({
    path: parent.path ? `${parent.path}/${name}` : name,
  }),
  doc: (parent: { path: string }, id: string) => {
    const path = `${parent.path}/${id}`;
    paths.push(path);
    return { path };
  },
}));
vi.mock('./firestore-observables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./firestore-observables')>()),
  docSnapshots: (...args: unknown[]) => snapshots(...args),
}));

it('reads the private query folder only below the global extension project', () => {
  paths.length = 0;
  snapshots.mockReturnValue(of({ exists: () => false }));
  const service = new ProjectItemService<IProjItemBrief>(
    {} as Firestore,
    {} as StoreApiService,
    'queries',
    'query',
  );
  const received: unknown[] = [];
  service
    .getFolder({ storeId: 'firestore', projectId: 'same' }, '')
    .subscribe((value) => received.push(value));
  expect(paths).toEqual([
    'ext/datatug/projects/same',
    'ext/datatug/projects/same/queries/~',
  ]);
  expect(received).toEqual([null]);
  expect(snapshots).toHaveBeenCalledTimes(1);
});
