import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';

import { EntityListCache, EntityService } from './entity.service';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../repo/github/github-user-token';
import { StoreApiService } from '../repo/store-api.service';
import { ProjectAssetsReadService } from '../project/project-assets-read.service';
import { firstValueFrom, Observable, of } from 'rxjs';
import countryDefinition from '../../project-files/fixtures/chinook-demo/entities/Country/Country.entity.json';
import { IEntity } from '../../models/definition/metapedia/entity';

describe('EntityService', () => {
  let service: EntityService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        EntityService,
        {
          provide: StoreApiService,
          useValue: {
            get: vi.fn(),
            post: vi.fn(),
            put: vi.fn(),
            delete: vi.fn(),
          },
        },
        { provide: HttpClient, useValue: { get: vi.fn(), post: vi.fn() } },
        {
          provide: ProjectAssetsReadService,
          useValue: {
            entities: vi.fn(() => of([])),
            entity: vi.fn(() => of({})),
          },
        },
      ],
    });
    service = TestBed.inject(EntityService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('does not reuse an entity-list cache for an explicitly scoped branch or actor transport', async () => {
    const assets = TestBed.inject(ProjectAssetsReadService);
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@folder',
      projectApi: 'cloud' as const,
      branch: 'topic',
    };
    await firstValueFrom(service.getAllEntities(ref));
    await firstValueFrom(service.getAllEntities(ref));
    const getEntities = assets.entities as unknown as ReturnType<typeof vi.fn>;
    expect(getEntities).toHaveBeenCalledTimes(2);
    expect(getEntities).toHaveBeenCalledWith(ref);
  });

  it('hydrates the inherited fields and options of the real Country fixture', async () => {
    const assets = TestBed.inject(ProjectAssetsReadService);
    vi.mocked(assets.entity).mockReturnValue(
      of(countryDefinition as unknown as IEntity),
    );
    const http = TestBed.inject(HttpClient);
    vi.mocked(http.get).mockReturnValue(
      of({
        fields: [{ id: 'CountryCode', type: 'string' }],
        options: { sources: [] },
      } as never),
    );

    const record = await firstValueFrom(
      service.getEntity(
        {
          storeId: 'github.com',
          projectId: 'datatug-demo-projects@datatug@demo-project-1',
          branch: 'main',
        },
        'Country',
      ),
    );

    expect(http.get).toHaveBeenCalledWith(
      'https://raw.githubusercontent.com/datatug/datatug-meta-iso/main/geo/country/country.json',
    );
    expect(record.dbo?.extends?.def).toBe(countryDefinition.extends.def);
    expect(record.dbo?.fields).toEqual([{ id: 'CountryCode', type: 'string' }]);
    expect(record.dbo?.options).toEqual({ sources: [] });
  });

  it('does not fetch inherited definitions from outside raw GitHub', async () => {
    const assets = TestBed.inject(ProjectAssetsReadService);
    vi.mocked(assets.entity).mockReturnValue(
      of({
        id: 'Country',
        extends: { def: 'https://example.com/entity.json' },
        fields: [],
      }),
    );
    const http = TestBed.inject(HttpClient);
    const record = await firstValueFrom(
      service.getEntity(
        { storeId: 'github.com', projectId: 'repo@owner' },
        'Country',
      ),
    );
    expect(http.get).not.toHaveBeenCalled();
    expect(record.dbo?.extends?.def).toBe('https://example.com/entity.json');
  });

  it('cancels an inherited definition request when the full-ref read is unsubscribed', () => {
    const assets = TestBed.inject(ProjectAssetsReadService);
    vi.mocked(assets.entity).mockReturnValue(
      of(countryDefinition as unknown as IEntity),
    );
    let cancelled = false;
    const http = TestBed.inject(HttpClient);
    vi.mocked(http.get).mockReturnValue(
      new Observable(() => () => {
        cancelled = true;
      }) as never,
    );
    const subscription = service
      .getEntity(
        {
          storeId: 'github.com',
          projectId: 'datatug-demo-projects@datatug@demo-project-1',
          branch: 'main',
        },
        'Country',
      )
      .subscribe();
    subscription.unsubscribe();
    expect(cancelled).toBe(true);
  });

  it('shares one entity-list cache between every EntityService instance', async () => {
    const assets = TestBed.inject(ProjectAssetsReadService);
    const other = TestBed.runInInjectionContext(() => new EntityService());
    const ref = { storeId: 'localhost:8989', projectId: 'p1' };
    await firstValueFrom(service.getAllEntities(ref));
    await firstValueFrom(other.getAllEntities(ref));
    expect(assets.entities).toHaveBeenCalledTimes(1);
    await firstValueFrom(other.getAllEntities(ref, true));
    expect(assets.entities).toHaveBeenCalledTimes(2);
  });

  it.each([GITHUB_SIGNED_OUT_EVENT, GITHUB_AUTHORITY_CHANGED_EVENT])(
    'reads the entities again after %s, so a signed-out reader\'s list is not served to the next one',
    async (event) => {
      const assets = TestBed.inject(ProjectAssetsReadService);
      const ref = { storeId: 'localhost:8989', projectId: 'p1' };
      await firstValueFrom(service.getAllEntities(ref));
      await firstValueFrom(service.getAllEntities(ref));
      expect(assets.entities).toHaveBeenCalledTimes(1);
      globalThis.dispatchEvent(new Event(event));
      await firstValueFrom(service.getAllEntities(ref));
      expect(assets.entities).toHaveBeenCalledTimes(2);
    },
  );

  it('stops listening for the sign-out events once the injector is destroyed', async () => {
    const cache = TestBed.inject(EntityListCache);
    const clearAll = vi.spyOn(cache, 'clearAll');
    TestBed.resetTestingModule();
    globalThis.dispatchEvent(new Event(GITHUB_SIGNED_OUT_EVENT));
    expect(clearAll).not.toHaveBeenCalled();
  });
  it('retains the source readonly marker through inherited hydration and refuses a lossy Save', async () => {
    const assets = TestBed.inject(ProjectAssetsReadService);
    vi.mocked(assets.entity).mockReturnValue(of({...countryDefinition, readOnly: true} as unknown as IEntity));
    vi.mocked(TestBed.inject(HttpClient).get).mockReturnValue(of({fields: [{id: 'CountryCode', type: 'string'}]}) as never);
    const item = await firstValueFrom(service.getEntity({storeId: 'firestore', projectId: 'project', spaceID: 'space'}, 'Country'));
    expect(item.dbo?.readOnly).toBe(true);
    expect(item.dbo?.extends?.def).toBe(countryDefinition.extends.def);
    await expect(firstValueFrom(service.saveEntity('http-localhost:8989', 'project', item.dbo as IEntity))).rejects.toThrow('cannot preserve all source fields');
    expect(TestBed.inject(StoreApiService).put).not.toHaveBeenCalled();
  });

});
