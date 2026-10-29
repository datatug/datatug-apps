import { HttpHeaders, HttpParams, HttpResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { type Observable, firstValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DatatugApiService } from '../base/datatug-api.service';
import { QueryDispatchService } from '../../queries/query-dispatch.service';
import {
  CLOUD_DEMO_DB_PICKS,
  CloudProjectApiService,
  catalogRevisionFromBody,
} from './cloud-project-api.service';

function setup(response: unknown = {}) {
  const post = vi.fn((endpoint: string, body: unknown) => {
    void endpoint;
    void body;
    return of(response);
  });
  const getResponse = vi.fn(
    (
      endpoint: string,
      params: HttpParams,
    ): Observable<HttpResponse<unknown>> => {
      void endpoint;
      void params;
      return of<HttpResponse<unknown>>(
        new HttpResponse({
          body: {
            format: 'datatug-demo-connections/v1',
            connections: [{ id: 'chinook-sqlite' }],
            connectionsRevision: 3,
          },
        }),
      );
    },
  );
  const invalidateConnectionCatalog = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: DatatugApiService, useValue: { post, getResponse } },
      {
        provide: QueryDispatchService,
        useValue: { invalidateConnectionCatalog },
      },
    ],
  });
  return {
    service: TestBed.inject(CloudProjectApiService),
    post,
    getResponse,
    invalidateConnectionCatalog,
  };
}

const ref = { storeId: 'firestore', spaceID: 'space-1', projectId: 'proj-1' };

describe('CloudProjectApiService', () => {
  it('posts create_cloud_project with the command id and title only', async () => {
    const h = setup({
      spaceID: 'space-1',
      projectID: 'proj-1',
      environmentID: 'dev',
    });
    const created = await firstValueFrom(
      h.service.createCloudProject({
        commandID: 'cmd-1',
        title: 'My first project',
      }),
    );
    expect(created).toEqual({
      spaceID: 'space-1',
      projectID: 'proj-1',
      environmentID: 'dev',
    });
    expect(h.post).toHaveBeenCalledWith(
      'datatug/projects/create_cloud_project',
      { commandID: 'cmd-1', title: 'My first project' },
    );
  });

  it('refuses a create response without a usable project address', async () => {
    const h = setup({ spaceID: 'bad/id', projectID: 'p' });
    await expect(
      firstValueFrom(
        h.service.createCloudProject({ commandID: 'c', title: 't' }),
      ),
    ).rejects.toThrow('without its address');
  });

  it('reads the Space-scoped connection catalog with its body revision', async () => {
    const h = setup();
    const catalog = await firstValueFrom(h.service.connectionCatalog(ref));
    expect(catalog).toEqual({
      connections: [{ id: 'chinook-sqlite' }],
      revision: '3',
    });
    expect(h.getResponse.mock.calls[0][0]).toBe(
      'datatug/projects/connection_catalog',
    );
    expect(h.getResponse.mock.calls[0][1].toString()).toBe(
      'storage=firestore&spaceID=space-1&project=proj-1',
    );
  });

  it('ignores an ETag: the revision comes from the body only', async () => {
    const h = setup();
    h.getResponse.mockReturnValueOnce(
      of(
        new HttpResponse({
          body: { connections: [] },
          headers: new HttpHeaders({ ETag: '"3"' }),
        }),
      ),
    );
    expect(await firstValueFrom(h.service.connectionCatalog(ref))).toEqual({
      connections: [],
    });
  });

  it('has no revision when the body carries none', async () => {
    const h = setup();
    h.getResponse.mockReturnValueOnce(
      of(new HttpResponse({ body: { connections: [] } })),
    );
    expect(await firstValueFrom(h.service.connectionCatalog(ref))).toEqual({
      connections: [],
    });
  });

  it.each([
    [7, '7'],
    ['7', '7'],
    [0, undefined],
    [1.5, undefined],
    ['07', undefined],
    [undefined, undefined],
  ])('reads body revision %j as %j', (value, revision) => {
    expect(catalogRevisionFromBody(value)).toBe(revision);
  });

  it('saves a DemoDB pick through save_connection with the revision read', async () => {
    const h = setup();
    await firstValueFrom(
      h.service.saveDemoConnection(ref, {
        demoDb: 'chinook',
        operationId: 'op-1',
        ifMatch: '3',
      }),
    );
    expect(h.post).toHaveBeenCalledWith('datatug/connections/save_connection', {
      storage: 'firestore',
      spaceID: 'space-1',
      project: 'proj-1',
      operationId: 'op-1',
      ifMatch: '3',
      demoDb: 'chinook',
    });
  });

  it('refuses non-Space projects before sending anything', async () => {
    const h = setup();
    await expect(
      firstValueFrom(
        h.service.saveDemoConnection(
          { storeId: 'firestore', projectId: 'p' },
          { demoDb: 'chinook', operationId: 'o', ifMatch: '1' },
        ),
      ),
    ).rejects.toThrow('own Space');
    await expect(
      firstValueFrom(h.service.connectionCatalog({ ...ref, branch: 'main' })),
    ).rejects.toThrow('own Space');
    expect(h.post).not.toHaveBeenCalled();
  });

  it('notifies listeners of saved connections', () => {
    const h = setup();
    const seen: unknown[] = [];
    h.service.connectionsChanged.subscribe((value) => seen.push(value));
    h.service.notifyConnectionsChanged(ref);
    expect(seen).toEqual([ref]);
  });

  it('drops the query dispatcher\'s shared catalog read before the lists re-read', () => {
    const h = setup();
    const order: string[] = [];
    h.invalidateConnectionCatalog.mockImplementation(() =>
      order.push('invalidate'),
    );
    h.service.connectionsChanged.subscribe(() => order.push('changed'));
    h.service.notifyConnectionsChanged(ref);
    expect(h.invalidateConnectionCatalog).toHaveBeenCalledWith(ref);
    expect(order).toEqual(['invalidate', 'changed']);
  });

  it('offers exactly Chinook and Northwind', () => {
    expect(CLOUD_DEMO_DB_PICKS.map((pick) => pick.demoDb)).toEqual([
      'chinook',
      'northwind',
    ]);
  });
});
