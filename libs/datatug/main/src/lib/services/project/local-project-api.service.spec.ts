import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import { StoreApiService } from '../repo/store-api.service';
import {
  LocalProjectApiService,
  localProjectStoreId,
  validLocalProjectId,
} from './local-project-api.service';

function setup(response: unknown) {
  const post = vi.fn(() => of(response)),
    get = vi.fn(() => of(response));
  TestBed.configureTestingModule({
    providers: [{ provide: StoreApiService, useValue: { get, post } }],
  });
  return { service: TestBed.inject(LocalProjectApiService), post, get };
}
describe('local project API', () => {
  it.each([
    '../secret',
    '/tmp/project',
    'firestore',
    'github.com',
    'http-localhost:8989/path',
    'https://user:password@example.org',
    'https://example.org/?token=x',
  ])('rejects unsafe agent destination %s', (value) => {
    expect(localProjectStoreId(value)).toBeUndefined();
  });
  it('normalizes an agent origin without accepting filesystem paths', () => {
    expect(localProjectStoreId('http://localhost:8989')).toBe(
      'http-localhost:8989',
    );
    expect(localProjectStoreId('localhost:8989')).toBe('http-localhost:8989');
    expect(validLocalProjectId('../escape')).toBe(false);
    expect(validLocalProjectId('Uppercase')).toBe(false);
    expect(validLocalProjectId('a'.repeat(65))).toBe(false);
    expect(validLocalProjectId('my-project_1')).toBe(true);
  });
  it.each(['project-', 'project_'])(
    'rejects a new project ID ending in punctuation before transport: %s',
    async (id) => {
      const h = setup({ id, title: 'Local project' });
      expect(validLocalProjectId(id)).toBe(false);
      await expect(
        firstValueFrom(
          h.service.create('http-localhost:8989', {
            id,
            title: 'Local project',
            operationId: 'create-invalid',
          }),
        ),
      ).rejects.toThrow('valid agent and project ID');
      expect(h.post).not.toHaveBeenCalled();
    },
  );
  it.each(['a', '0', 'a_b-c', 'a'.repeat(64)])(
    'preserves valid new project ID %s',
    (id) => {
      expect(validLocalProjectId(id)).toBe(true);
    },
  );
  it.each(['', '-project', '_project', 'Uppercase', 'a'.repeat(65), 'a\n'])(
    'rejects malformed new project ID %s',
    (id) => {
      expect(validLocalProjectId(id)).toBe(false);
    },
  );
  it('does not narrow legacy project IDs during restore', async () => {
    const id = 'Legacy project-';
    const h = setup({
      operationId: 'restore-legacy',
      project: { id, title: 'Legacy project', archived: false },
    });
    await firstValueFrom(
      h.service.archive('http-localhost:8989', id, false, 'restore-legacy'),
    );
    expect(h.post).toHaveBeenCalledWith(
      'http-localhost:8989',
      '/projects/archive_project',
      {
        storage: 'local',
        project: id,
        archived: false,
        operationId: 'restore-legacy',
      },
    );
  });
  it('creates using only an ID, title and replay operation, never a filesystem path', async () => {
    const h = setup({
      id: 'new-project',
      title: 'New project',
      access: 'private',
      archived: false,
    });
    const changed: string[] = [];
    h.service.changed.subscribe((value) => changed.push(value));
    await firstValueFrom(
      h.service.create('http-localhost:8989', {
        id: 'new-project',
        title: 'New project',
        operationId: 'op-1',
      }),
    );
    expect(h.post).toHaveBeenCalledWith(
      'http-localhost:8989',
      '/projects/create_project',
      {
        store: 'local',
        id: 'new-project',
        title: 'New project',
        operationId: 'op-1',
      },
    );
    expect(changed).toEqual(['http-localhost:8989']);
  });
  it('reads active and archived registry entries with explicit capabilities', async () => {
    const response = {
      canCreate: false,
      canArchive: true,
      projects: [
        { id: 'kept', title: 'Kept', access: 'private', archived: true },
      ],
    };
    const h = setup(response);
    expect(
      await firstValueFrom(h.service.registry('http-localhost:8989')),
    ).toEqual(response);
    expect(h.get).toHaveBeenCalledWith(
      'http-localhost:8989',
      '/projects/registry',
    );
  });
  it('does not acknowledge an archive result for another project or operation', async () => {
    const h = setup({
      operationId: 'other',
      project: { id: 'kept', archived: true },
    });
    await expect(
      firstValueFrom(
        h.service.archive('http-localhost:8989', 'kept', true, 'op-1'),
      ),
    ).rejects.toThrow('could not be confirmed');
  });
  it('restores using the same lifecycle route and verifies the result', async () => {
    const h = setup({
      operationId: 'op-1',
      project: {
        id: 'kept',
        title: 'Kept',
        access: 'private',
        archived: false,
      },
    });
    expect(
      (
        await firstValueFrom(
          h.service.archive('http-localhost:8989', 'kept', false, 'op-1'),
        )
      ).archived,
    ).toBe(false);
    expect(h.post).toHaveBeenCalledWith(
      'http-localhost:8989',
      '/projects/archive_project',
      {
        storage: 'local',
        project: 'kept',
        archived: false,
        operationId: 'op-1',
      },
    );
  });
});
